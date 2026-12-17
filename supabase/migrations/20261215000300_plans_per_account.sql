-- ---------------------------------------------------------------------------
-- Pro belongs to the account, not the shop.
--
-- Before this migration a subscription was one row per business. A person who
-- ran two kitchens paid twice, and the plan followed the shop instead of the
-- person. Now:
--   * subscriptions is keyed by the account (auth.users.id),
--   * the paid plan covers every business that account owns,
--   * a business reads its plan from its owner,
--   * invoices carry the account too, so the account page can list them.
--
-- Existing rows are moved to the current owner of their business.
-- ---------------------------------------------------------------------------

alter table public.subscriptions
  add column if not exists user_id uuid references auth.users (id) on delete cascade;

alter table public.subscription_invoices
  add column if not exists user_id uuid references auth.users (id) on delete cascade;

-- The owner of the business at the time of the move becomes the payer.
update public.subscriptions s
   set user_id = m.user_id
  from public.memberships m
 where m.business_id = s.business_id
   and m.role = 'owner'
   and m.status = 'active'
   and s.user_id is null;

update public.subscription_invoices i
   set user_id = m.user_id
  from public.memberships m
 where m.business_id = i.business_id
   and m.role = 'owner'
   and m.status = 'active'
   and i.user_id is null;

-- A subscription with no owner can never be reached or billed again.
delete from public.subscriptions where user_id is null;

-- One account may already own several paid shops. Keep the latest paid date
-- for each account before the new key is built.
create temp table merged_subscriptions on commit drop as
select user_id, max(paid_until) as paid_until
from public.subscriptions
where user_id is not null
group by user_id;

-- The old policies name business_id, so they go before the column.
drop policy if exists subscriptions_select_owner on public.subscriptions;
drop policy if exists subscription_invoices_select_owner on public.subscription_invoices;

alter table public.subscriptions
  drop constraint if exists subscriptions_pkey,
  drop column if exists business_id,
  alter column user_id set not null;

delete from public.subscriptions;

insert into public.subscriptions (user_id, paid_until)
select user_id, paid_until from merged_subscriptions;

alter table public.subscriptions
  add constraint subscriptions_pkey primary key (user_id);

-- Invoices stay readable after the shop is deleted, so business_id is optional
-- and the account is the link.
alter table public.subscription_invoices alter column business_id drop not null;

create index if not exists subscription_invoices_user_idx
  on public.subscription_invoices (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Row level security: you read your own plan, admins read every plan.
-- ---------------------------------------------------------------------------

drop policy if exists subscriptions_select_owner on public.subscriptions;
drop policy if exists subscriptions_select_own on public.subscriptions;
create policy subscriptions_select_own on public.subscriptions
  for select to authenticated
  using (user_id = auth.uid() or public.is_platform_admin());

drop policy if exists subscription_invoices_select_owner on public.subscription_invoices;
drop policy if exists subscription_invoices_select_own on public.subscription_invoices;
create policy subscription_invoices_select_own on public.subscription_invoices
  for select to authenticated
  using (user_id = auth.uid() or public.is_platform_admin());

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- The plan of one account. Defaults to the caller.
create or replace function public.user_plan(p_user_id uuid default auth.uid())
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when exists (
      select 1 from public.subscriptions s
      where s.user_id = p_user_id and s.paid_until > now()
    ) then 'paid'
    else 'free'
  end;
$$;

grant execute on function public.user_plan(uuid) to authenticated, service_role;

-- The plan of a shop is the plan of the person who owns it.
create or replace function public.business_plan(p_business_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when exists (
      select 1
      from public.memberships m
      join public.subscriptions s on s.user_id = m.user_id
      where m.business_id = p_business_id
        and m.role = 'owner'
        and m.status = 'active'
        and s.paid_until > now()
    ) then 'paid'
    else 'free'
  end;
$$;

-- ---------------------------------------------------------------------------
-- A new shop no longer carries a subscription row. The account already has
-- one when it pays.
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

  insert into public.audit_log (business_id, actor_user_id, actor_role, action, target_type, target_id)
  values (v_id, p_user_id, 'owner', 'business.created', 'business', v_id::text);

  return v_id;
end;
$$;

revoke all on function public.create_business_internal(uuid, text) from public, anon, authenticated;

-- The Free plan allows 3 businesses per account. Pro lifts the cap.
create or replace function public.create_business(p_name text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_owned integer;
  v_paid boolean;
begin
  if v_uid is null then
    raise exception 'Sign in first';
  end if;

  select count(*) into v_owned
  from public.memberships
  where user_id = v_uid and role = 'owner' and status = 'active';

  v_paid := public.user_plan(v_uid) = 'paid';

  if not v_paid and v_owned >= 3 then
    raise exception 'The Free plan allows 3 businesses. Delete one, or go Pro to add more.'
      using errcode = 'P0001';
  end if;

  if v_owned >= 25 then
    raise exception 'You already own 25 businesses';
  end if;

  return public.create_business_internal(v_uid, p_name);
end;
$$;

revoke all on function public.create_business(text) from public, anon;
grant execute on function public.create_business(text) to authenticated;

-- ---------------------------------------------------------------------------
-- Checkout: the invoice now names the account as well as the shop.
-- ---------------------------------------------------------------------------

create or replace function public.create_subscription_invoice(
  p_business_id  uuid,
  p_code         text,
  p_provider_ref text
)
returns table (invoice_id uuid, amount_sen integer, months integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_price    public.plan_prices;
  v_existing public.subscription_invoices;
  v_id       uuid;
begin
  if not (
    public.has_role(p_business_id, array['owner'])
    or coalesce(auth.role(), '') = 'service_role'
  ) then
    raise exception 'Only the owner may start a payment' using errcode = '42501';
  end if;

  if v_uid is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.businesses b
    where b.id = p_business_id and b.status = 'active'
  ) then
    raise exception 'This business is suspended' using errcode = '42501';
  end if;

  if p_provider_ref is null or length(btrim(p_provider_ref)) < 8 then
    raise exception 'Bad payment reference';
  end if;

  select * into v_price from public.plan_prices p where p.code = p_code and p.is_active;
  if not found then
    raise exception 'Unknown plan %', p_code;
  end if;

  -- A retried request with the same reference returns the first invoice.
  select * into v_existing
  from public.subscription_invoices i
  where i.provider_ref = p_provider_ref;

  if found then
    return query select v_existing.id, v_existing.amount_sen, v_price.months;
    return;
  end if;

  insert into public.subscription_invoices
    (business_id, user_id, amount_sen, provider_ref, status, period_start, period_end)
  values
    (p_business_id, v_uid, v_price.amount_sen, p_provider_ref, 'pending', now(),
     now() + make_interval(months => v_price.months))
  returning id into v_id;

  return query select v_id, v_price.amount_sen, v_price.months;
end;
$$;

revoke all on function public.create_subscription_invoice(uuid, text, text)
  from public, anon;
grant execute on function public.create_subscription_invoice(uuid, text, text)
  to authenticated, service_role;

-- Called only by the Bayarcash callback, with the service role key.
create or replace function public.apply_subscription_payment(
  p_provider_ref text,
  p_callback     jsonb default '{}'::jsonb
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inv  public.subscription_invoices;
  v_span interval;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the payment callback may call this' using errcode = '42501';
  end if;

  select * into v_inv
  from public.subscription_invoices i
  where i.provider_ref = p_provider_ref
  for update;

  if not found then
    raise exception 'Unknown invoice %', p_provider_ref;
  end if;

  -- Bayarcash may send the same callback again. Pay once.
  if v_inv.status = 'paid' then
    return 'already';
  end if;

  if v_inv.user_id is null then
    raise exception 'Invoice % has no account', p_provider_ref;
  end if;

  v_span := v_inv.period_end - v_inv.period_start;

  update public.subscription_invoices
     set status = 'paid', raw_callback = p_callback
   where id = v_inv.id;

  insert into public.subscriptions (user_id, paid_until)
  values (v_inv.user_id, now() + v_span)
  on conflict (user_id) do update
    set paid_until = greatest(coalesce(public.subscriptions.paid_until, now()), now()) + v_span,
        updated_at = now();

  insert into public.audit_log (business_id, actor_user_id, actor_role, action, target_type, target_id, details)
  values (v_inv.business_id, null, 'system', 'subscription.paid', 'invoice', v_inv.id::text,
          jsonb_build_object('amount_sen', v_inv.amount_sen, 'months', v_span));

  return 'paid';
end;
$$;

revoke all on function public.apply_subscription_payment(text, jsonb)
  from public, anon, authenticated;
grant execute on function public.apply_subscription_payment(text, jsonb)
  to service_role;

-- ---------------------------------------------------------------------------
-- Admin: the business list reads the owner's plan, and a new list shows the
-- paying accounts.
-- ---------------------------------------------------------------------------

drop function if exists public.admin_list_businesses();

create or replace function public.admin_list_businesses()
returns table (
  business_id     uuid,
  name            text,
  slug            text,
  status          text,
  plan            text,
  paid_until      timestamptz,
  created_at      timestamptz,
  owner_email     text,
  orders_today    bigint,
  sales_today_sen bigint
)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
begin
  if not public.is_platform_admin() then
    raise exception 'Platform admins only' using errcode = '42501';
  end if;

  return query
  select b.id,
         b.name,
         b.slug::text,
         b.status,
         public.business_plan(b.id),
         s.paid_until,
         b.created_at,
         u.email::text,
         (select count(*) from public.orders o
           where o.business_id = b.id and o.business_date = public.kl_today()),
         (select coalesce(sum(o.total_sen), 0) from public.orders o
           where o.business_id = b.id
             and o.business_date = public.kl_today()
             and o.payment_status = 'paid'
             and o.status <> 'cancelled')
  from public.businesses b
  left join public.memberships m
    on m.business_id = b.id and m.role = 'owner' and m.status = 'active'
  left join auth.users u on u.id = m.user_id
  left join public.subscriptions s on s.user_id = m.user_id
  order by b.created_at desc;
end;
$$;

revoke all on function public.admin_list_businesses() from public, anon;
grant execute on function public.admin_list_businesses() to authenticated;

create or replace function public.admin_set_paid_until(
  p_business_id uuid,
  p_paid_until  timestamptz
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid;
begin
  if not public.is_platform_admin() then
    raise exception 'Platform admins only' using errcode = '42501';
  end if;

  select m.user_id into v_owner
  from public.memberships m
  where m.business_id = p_business_id and m.role = 'owner' and m.status = 'active'
  limit 1;

  if v_owner is null then
    raise exception 'This business has no owner';
  end if;

  insert into public.subscriptions (user_id, paid_until)
  values (v_owner, p_paid_until)
  on conflict (user_id) do update
    set paid_until = excluded.paid_until, updated_at = now();

  insert into public.audit_log
    (business_id, actor_user_id, actor_role, action, target_type, target_id, details)
  values
    (p_business_id, auth.uid(), 'platform_admin', 'subscription.admin_set', 'business',
     p_business_id::text, jsonb_build_object('paid_until', p_paid_until));
end;
$$;

revoke all on function public.admin_set_paid_until(uuid, timestamptz) from public, anon;
grant execute on function public.admin_set_paid_until(uuid, timestamptz) to authenticated;

-- One row per paying account, for the admin Plans tab.
create or replace function public.admin_list_paid_plans()
returns table (
  user_id        uuid,
  email          text,
  display_name   text,
  plan           text,
  paid_until     timestamptz,
  businesses     bigint,
  invoices_paid  bigint,
  total_paid_sen bigint,
  last_paid_at   timestamptz
)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
begin
  if not public.is_platform_admin() then
    raise exception 'Platform admins only' using errcode = '42501';
  end if;

  return query
  select s.user_id,
         u.email::text,
         nullif(btrim(coalesce(u.raw_user_meta_data ->> 'display_name', '')), ''),
         case when s.paid_until > now() then 'paid' else 'free' end,
         s.paid_until,
         (select count(*) from public.memberships m
           where m.user_id = s.user_id and m.role = 'owner' and m.status = 'active'),
         (select count(*) from public.subscription_invoices i
           where i.user_id = s.user_id and i.status = 'paid'),
         (select coalesce(sum(i.amount_sen), 0) from public.subscription_invoices i
           where i.user_id = s.user_id and i.status = 'paid'),
         (select max(i.created_at) from public.subscription_invoices i
           where i.user_id = s.user_id and i.status = 'paid')
  from public.subscriptions s
  join auth.users u on u.id = s.user_id
  order by s.paid_until desc nulls last;
end;
$$;

revoke all on function public.admin_list_paid_plans() from public, anon;
grant execute on function public.admin_list_paid_plans() to authenticated;
