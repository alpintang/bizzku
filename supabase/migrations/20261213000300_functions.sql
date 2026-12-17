-- Phase 1 · helpers, guards and atomic tenant creation.

-- ---------------------------------------------------------------------------
-- Small helpers
-- ---------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create or replace function public.kl_today()
returns date
language sql
stable
as $$
  select (now() at time zone 'Asia/Kuala_Lumpur')::date;
$$;

-- True when the signed-in user is an active member of p_business_id with one
-- of the given roles. SECURITY DEFINER so RLS policies can use it without
-- granting read access to memberships.
create or replace function public.has_role(p_business_id uuid, p_roles text[])
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select exists (
    select 1
    from public.memberships m
    where m.business_id = p_business_id
      and m.user_id = auth.uid()
      and m.status = 'active'
      and m.role = any (p_roles)
  );
$$;

-- Platform admins also need a session that passed MFA (aal2). A password-only
-- admin session passes no policy.
create or replace function public.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select exists (select 1 from public.platform_admins a where a.user_id = auth.uid())
     and coalesce((auth.jwt() ->> 'aal'), '') = 'aal2';
$$;

create or replace function public.business_plan(p_business_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when exists (
      select 1 from public.subscriptions s
      where s.business_id = p_business_id and s.paid_until > now()
    ) then 'paid'
    else 'free'
  end;
$$;

-- ---------------------------------------------------------------------------
-- Daily order numbers: one atomic statement, safe under concurrency
-- ---------------------------------------------------------------------------

create or replace function public.next_order_number(p_business_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_date date := public.kl_today();
  v_number integer;
begin
  insert into public.order_number_counters (business_id, business_date, last_number)
  values (p_business_id, v_date, 1)
  on conflict (business_id, business_date)
    do update set last_number = public.order_number_counters.last_number + 1
  returning last_number into v_number;

  return v_number;
end;
$$;

-- Clients must not burn order numbers, so only the trigger may call this.
revoke all on function public.next_order_number(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Order guards
-- ---------------------------------------------------------------------------

create or replace function public.orders_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.order_number := coalesce(new.order_number, public.next_order_number(new.business_id));
    new.business_date := public.kl_today();
    new.created_by := coalesce(new.created_by, auth.uid());

    -- A customer order must start held, never on the kitchen board.
    if new.source in ('table', 'pickup', 'preorder') and new.status <> 'awaiting_payment' then
      raise exception 'Customer orders must start as awaiting_payment';
    end if;
    return new;
  end if;

  -- Immutable identity fields.
  if new.business_id <> old.business_id
     or new.order_number <> old.order_number
     or new.business_date <> old.business_date
     or new.public_token <> old.public_token
     or new.source <> old.source then
    raise exception 'Order identity fields cannot be changed';
  end if;

  if new.status is distinct from old.status then
    if not (
      (old.status = 'awaiting_payment' and new.status in ('new', 'cancelled'))
      or (old.status = 'new' and new.status in ('preparing', 'cancelled'))
      or (old.status = 'preparing' and new.status in ('ready', 'cancelled'))
      or (old.status = 'ready' and new.status in ('completed', 'cancelled'))
      or old.status = new.status
    ) then
      raise exception 'Invalid order status change: % to %', old.status, new.status;
    end if;
  end if;

  if new.payment_status is distinct from old.payment_status then
    if not (
      (old.payment_status = 'unpaid' and new.payment_status in ('paid'))
      or (old.payment_status = 'paid' and new.payment_status in ('refunded'))
      or old.payment_status = new.payment_status
    ) then
      raise exception 'Invalid payment status change: % to %', old.payment_status, new.payment_status;
    end if;
  end if;

  -- The kitchen never sees an unpaid customer order. This holds even if a
  -- future code path forgets the UI rule.
  if new.status in ('new', 'preparing', 'ready', 'completed')
     and new.source in ('table', 'pickup', 'preorder')
     and new.payment_status <> 'paid' then
    raise exception 'Order % needs confirmed payment before the kitchen sees it', new.order_number;
  end if;

  -- Kitchen accounts may change preparation status and nothing else.
  if auth.uid() is not null
     and public.has_role(new.business_id, array['kitchen'])
     and not public.has_role(new.business_id, array['owner', 'cashier']) then
    if new.payment_status is distinct from old.payment_status
       or new.total_sen is distinct from old.total_sen
       or new.note is distinct from old.note
       or new.table_id is distinct from old.table_id
       or new.client_request_id is distinct from old.client_request_id then
      raise exception 'Kitchen accounts can only change preparation status';
    end if;
  end if;

  return new;
end;
$$;

-- Totals are recalculated from the lines, never trusted from the client.
create or replace function public.order_items_sync_total()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order_id uuid := coalesce(new.order_id, old.order_id);
  v_status text;
begin
  select payment_status into v_status from public.orders where id = v_order_id;
  if v_status is not null and v_status <> 'unpaid' then
    raise exception 'Items of a paid or refunded order cannot change';
  end if;

  update public.orders o
  set total_sen = coalesce((
        select sum(oi.price_sen * oi.quantity)::int
        from public.order_items oi
        where oi.order_id = v_order_id
      ), 0),
      updated_at = now()
  where o.id = v_order_id;

  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- Tenant creation (signup)
-- ---------------------------------------------------------------------------

create or replace function public.create_business_internal(p_user_id uuid, p_name text)
returns uuid
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_base text;
  v_slug text;
  v_try integer := 0;
  v_id uuid;
begin
  if p_user_id is null then
    raise exception 'No user';
  end if;
  if p_name is null or length(btrim(p_name)) = 0 then
    raise exception 'Business name is required';
  end if;

  v_base := btrim(lower(regexp_replace(btrim(p_name), '[^a-zA-Z0-9]+', '-', 'g')), '-');
  v_base := left(coalesce(nullif(v_base, ''), 'business'), 32);

  loop
    v_slug := case when v_try = 0 then v_base else v_base || '-' || v_try::text end;
    exit when not exists (select 1 from public.businesses b where b.slug = v_slug);
    v_try := v_try + 1;
    if v_try > 50 then
      v_slug := v_base || '-' || substr(encode(extensions.gen_random_bytes(4), 'hex'), 1, 6);
      exit;
    end if;
  end loop;

  insert into public.businesses (name, slug)
  values (btrim(p_name), v_slug)
  returning id into v_id;

  insert into public.memberships (business_id, user_id, role, status)
  values (v_id, p_user_id, 'owner', 'active');

  insert into public.subscriptions (business_id) values (v_id);

  insert into public.audit_log (business_id, actor_user_id, actor_role, action, target_type, target_id)
  values (v_id, p_user_id, 'owner', 'business.created', 'business', v_id::text);

  return v_id;
end;
$$;

revoke all on function public.create_business_internal(uuid, text) from public, anon, authenticated;

-- Callable by a signed-in user without a business (for example after Google signup).
create or replace function public.create_business(p_name text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_owned integer;
begin
  if v_uid is null then
    raise exception 'Sign in first';
  end if;

  select count(*) into v_owned
  from public.memberships
  where user_id = v_uid and role = 'owner' and status = 'active';

  if v_owned >= 5 then
    raise exception 'You already own 5 businesses';
  end if;

  return public.create_business_internal(v_uid, p_name);
end;
$$;

-- Signup with an email creates the business in the same transaction as the user.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := nullif(btrim(coalesce(new.raw_user_meta_data ->> 'business_name', '')), '');
begin
  if v_name is not null then
    perform public.create_business_internal(new.id, v_name);
  end if;
  return new;
end;
$$;

-- Links invite rows to the account on first sign-in.
create or replace function public.claim_pending_memberships()
returns integer
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_count integer;
begin
  if auth.uid() is null or v_email = '' then
    return 0;
  end if;

  update public.memberships
  set user_id = auth.uid(), status = 'active'
  where user_id is null
    and status = 'invited'
    and lower(invited_email) = v_email;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- Audit triggers for sensitive changes
-- ---------------------------------------------------------------------------

create or replace function public.audit_membership_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_business uuid := coalesce(new.business_id, old.business_id);
begin
  insert into public.audit_log (business_id, actor_user_id, action, target_type, target_id, details)
  values (
    v_business,
    auth.uid(),
    case tg_op
      when 'INSERT' then 'membership.added'
      when 'UPDATE' then 'membership.changed'
      else 'membership.removed'
    end,
    'membership',
    coalesce(new.id, old.id)::text,
    jsonb_build_object(
      'role', coalesce(new.role, old.role),
      'status', coalesce(new.status, old.status),
      'user_id', coalesce(new.user_id, old.user_id)
    )
  );
  return null;
end;
$$;

create or replace function public.audit_gateway_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.audit_log (business_id, actor_user_id, action, target_type, target_id, details)
  values (
    new.business_id, auth.uid(), 'gateway.secret_changed', 'gateway_account', new.id::text,
    jsonb_build_object('provider', new.provider)
  );
  return null;
end;
$$;

create or replace function public.audit_payment_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.payment_status is distinct from old.payment_status then
    insert into public.audit_log (business_id, actor_user_id, action, target_type, target_id, details)
    values (
      new.business_id, auth.uid(), 'order.payment_changed', 'order', new.id::text,
      jsonb_build_object('from', old.payment_status, 'to', new.payment_status,
                         'total_sen', new.total_sen)
    );
  end if;
  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

create trigger businesses_touch before update on public.businesses
  for each row execute function public.set_updated_at();
create trigger orders_touch before update on public.orders
  for each row execute function public.set_updated_at();
create trigger subscriptions_touch before update on public.subscriptions
  for each row execute function public.set_updated_at();
create trigger gateway_accounts_touch before update on public.gateway_accounts
  for each row execute function public.set_updated_at();

create trigger orders_assign_number before insert or update on public.orders
  for each row execute function public.orders_guard();

create trigger order_items_total after insert or update or delete on public.order_items
  for each row execute function public.order_items_sync_total();

create trigger membership_audit after insert or update or delete on public.memberships
  for each row execute function public.audit_membership_change();
create trigger gateway_audit after insert or update on public.gateway_accounts
  for each row execute function public.audit_gateway_change();
create trigger payment_audit after update on public.orders
  for each row execute function public.audit_payment_change();

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();
