-- Online payment timeout: a held customer order is cancelled after 10 minutes
-- without a confirmed payment.

create or replace function public.expire_stale_orders()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer := 0;
begin
  update public.orders
  set status = 'cancelled',
      cancel_reason = 'Payment timed out after 10 minutes',
      updated_at = now()
  where status = 'awaiting_payment'
    and payment_status = 'unpaid'
    and source in ('table', 'pickup', 'preorder')
    and created_at < now() - interval '10 minutes';

  get diagnostics v_count = row_count;

  update public.payments p
  set status = 'failed'
  from public.orders o
  where p.order_id = o.id
    and p.status = 'pending'
    and o.status = 'cancelled'
    and o.cancel_reason = 'Payment timed out after 10 minutes';

  return v_count;
end;
$$;

comment on function public.expire_stale_orders() is
  'Cancels held online-payment orders older than 10 minutes and fails their pending payments.';

revoke all on function public.expire_stale_orders() from public, anon, authenticated;
grant execute on function public.expire_stale_orders() to service_role;

-- Status page: expire stale orders first and return the cancel reason.
create or replace function public.get_public_order(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order jsonb;
begin
  perform public.expire_stale_orders();

  select jsonb_build_object(
    'business_name', b.name,
    'business_slug', b.slug::text,
    'order_number', o.order_number,
    'source', o.source,
    'status', o.status,
    'payment_status', o.payment_status,
    'total_sen', o.total_sen,
    'note', o.note,
    'table_label', t.label,
    'pickup_at', o.pickup_at,
    'cancel_reason', o.cancel_reason,
    'online_payment', o.payment_status = 'unpaid'
      and o.status = 'awaiting_payment'
      and public.business_plan(b.id) = 'paid'
      and public.is_business_active(b.id)
      and exists (
        select 1 from public.gateway_accounts g
        where g.business_id = b.id and g.provider = 'bayarcash'
      ),
    'created_at', o.created_at,
    'updated_at', o.updated_at,
    'items', coalesce((
      select jsonb_agg(
               jsonb_build_object(
                 'name', oi.name,
                 'quantity', oi.quantity,
                 'price_sen', oi.price_sen,
                 'options', oi.options
               )
               order by oi.id
             )
      from public.order_items oi
      where oi.order_id = o.id
    ), '[]'::jsonb)
  )
  into v_order
  from public.orders o
  join public.businesses b on b.id = o.business_id
  left join public.tables t on t.id = o.table_id
  where p_token is not null
    and length(p_token) between 16 and 64
    and o.public_token = p_token;

  return v_order;
end;
$$;

revoke all on function public.get_public_order(text) from public, anon, authenticated;
grant execute on function public.get_public_order(text) to anon, authenticated;

-- Run the sweep every minute when pg_cron is available. If the extension is
-- not installed, reads of the status page and checkout still expire old orders.
do $$
begin
  begin
    execute 'create extension if not exists pg_cron';
  exception when others then
    null;
  end;

  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin
      execute 'select cron.unschedule(''expire-stale-orders'')';
    exception when others then
      null;
    end;
    begin
      execute 'select cron.schedule(''expire-stale-orders'', ''* * * * *'', ''select public.expire_stale_orders();'')';
    exception when others then
      null;
    end;
  end if;
end
$$;
