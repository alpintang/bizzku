-- The admin list also shows today's sales for each business.
-- Only paid orders count, and a cancelled order is never money.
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
  left join public.subscriptions s on s.business_id = b.id
  left join public.memberships m
    on m.business_id = b.id and m.role = 'owner' and m.status = 'active'
  left join auth.users u on u.id = m.user_id
  order by b.created_at desc;
end;
$$;

revoke all on function public.admin_list_businesses() from public, anon;
grant execute on function public.admin_list_businesses() to authenticated;
