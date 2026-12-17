-- Phase 4 · plans, subscription billing and platform admin actions.
--
-- Plan rules (agreed):
--   free  · unlimited menu items and orders, 1 AI import per month, no online payments
--   paid  · 5 AI imports per month, online payments through Bayarcash
--
-- Money is integer sen. Prices live in a table so they can change without code.

create table public.plan_prices (
  code       text primary key check (code in ('monthly', 'yearly')),
  label      text not null,
  amount_sen integer not null check (amount_sen between 100 and 3000000),
  months     integer not null check (months between 1 and 12),
  is_active  boolean not null default true,
  updated_at timestamptz not null default now()
);

comment on table public.plan_prices is
  'Dapurly Pro prices. Change a row to change the price; no deploy needed.';

insert into public.plan_prices (code, label, amount_sen, months) values
  ('monthly', 'Dapurly Pro · 1 month',  3900,  1),
  ('yearly',  'Dapurly Pro · 12 months', 39000, 12);

alter table public.plan_prices enable row level security;

create policy plan_prices_select on public.plan_prices
  for select to authenticated
  using (true);

-- ---------------------------------------------------------------------------
-- Plan helpers
-- ---------------------------------------------------------------------------

create or replace function public.plan_ai_limit(p_business_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select case public.business_plan(p_business_id) when 'paid' then 5 else 1 end;
$$;

comment on function public.plan_ai_limit(uuid) is
  'AI menu imports allowed each month. Free plan: 1. Paid plan: 5.';

-- ---------------------------------------------------------------------------
-- Subscription invoices, created before the payer leaves for Bayarcash
-- ---------------------------------------------------------------------------

create or replace function public.create_subscription_invoice(
  p_business_id uuid,
  p_code        text,
  p_provider_ref text
)
returns table (invoice_id uuid, amount_sen integer, months integer)
language plpgsql
security definer
set search_path = public
as $$
declare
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
    (business_id, amount_sen, provider_ref, status, period_start, period_end)
  values
    (p_business_id, v_price.amount_sen, p_provider_ref, 'pending', now(),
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

  v_span := v_inv.period_end - v_inv.period_start;

  update public.subscription_invoices
     set status = 'paid', raw_callback = p_callback
   where id = v_inv.id;

  insert into public.subscriptions (business_id, paid_until)
  values (v_inv.business_id, now() + v_span)
  on conflict (business_id) do update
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

create or replace function public.fail_subscription_invoice(
  p_provider_ref text,
  p_callback     jsonb default '{}'::jsonb
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inv public.subscription_invoices;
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

  if v_inv.status = 'paid' then
    return 'paid';
  end if;

  update public.subscription_invoices
     set status = 'failed', raw_callback = p_callback
   where id = v_inv.id and status = 'pending';

  return 'failed';
end;
$$;

revoke all on function public.fail_subscription_invoice(text, jsonb)
  from public, anon, authenticated;
grant execute on function public.fail_subscription_invoice(text, jsonb)
  to service_role;

-- ---------------------------------------------------------------------------
-- Platform admin actions. is_platform_admin() already requires aal2 (MFA).
-- ---------------------------------------------------------------------------

create or replace function public.admin_list_businesses()
returns table (
  business_id  uuid,
  name         text,
  slug         text,
  status       text,
  plan         text,
  paid_until   timestamptz,
  created_at   timestamptz,
  owner_email  text,
  orders_today bigint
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
           where o.business_id = b.id and o.business_date = public.kl_today())
  from public.businesses b
  left join public.subscriptions s on s.business_id = b.id
  left join public.memberships m
    on m.business_id = b.id and m.role = 'owner' and m.status = 'active'
  left join auth.users u on u.id = m.user_id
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
begin
  if not public.is_platform_admin() then
    raise exception 'Platform admins only' using errcode = '42501';
  end if;

  insert into public.subscriptions (business_id, paid_until)
  values (p_business_id, p_paid_until)
  on conflict (business_id) do update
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

create or replace function public.admin_set_business_status(
  p_business_id uuid,
  p_status      text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_platform_admin() then
    raise exception 'Platform admins only' using errcode = '42501';
  end if;

  if p_status not in ('active', 'suspended') then
    raise exception 'Unknown business status %', p_status;
  end if;

  update public.businesses
     set status = p_status, updated_at = now()
   where id = p_business_id;

  if not found then
    raise exception 'Business not found';
  end if;

  insert into public.audit_log
    (business_id, actor_user_id, actor_role, action, target_type, target_id, details)
  values
    (p_business_id, auth.uid(), 'platform_admin',
     case when p_status = 'suspended' then 'business.suspended' else 'business.reactivated' end,
     'business', p_business_id::text, '{}'::jsonb);
end;
$$;

revoke all on function public.admin_set_business_status(uuid, text) from public, anon;
grant execute on function public.admin_set_business_status(uuid, text) to authenticated;
