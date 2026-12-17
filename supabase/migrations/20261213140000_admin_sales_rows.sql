-- Platform-wide sales rows for the admin console. Staff only, MFA level 2.
create or replace function public.admin_sales_rows(p_range text default 'day')
returns table (business_date date, total_sen integer)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_start date;
begin
  if not public.is_platform_admin() then
    raise exception 'Platform admins only' using errcode = '42501';
  end if;

  v_start := case p_range
    when 'month' then (date_trunc('month', public.kl_today()) - interval '11 months')::date
    when 'year' then make_date(extract(year from public.kl_today())::int - 4, 1, 1)
    else public.kl_today() - 13
  end;

  return query
  select o.business_date, o.total_sen
  from public.orders o
  where o.business_date >= v_start
    and o.business_date <= public.kl_today()
    and o.payment_status = 'paid'
    and o.status <> 'cancelled';
end;
$$;

revoke all on function public.admin_sales_rows(text) from public, anon;
grant execute on function public.admin_sales_rows(text) to authenticated;
