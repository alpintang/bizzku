-- Phase 3 · a customer reads one order through its unguessable link.
-- The token is 32 random hex characters. Only safe fields are returned:
-- no ids, no staff ids, no payment provider details.

create or replace function public.get_public_order(p_token text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'business_name', b.name,
    'business_slug', b.slug::text,
    'order_number', o.order_number,
    'source', o.source,
    'status', o.status,
    'payment_status', o.payment_status,
    'total_sen', o.total_sen,
    'note', o.note,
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
  from public.orders o
  join public.businesses b on b.id = o.business_id
  where p_token is not null
    and length(p_token) between 16 and 64
    and o.public_token = p_token;
$$;

comment on function public.get_public_order(text) is
  'Order status for one customer link. Reads by public token only and returns no internal ids.';

revoke all on function public.get_public_order(text) from public, anon, authenticated;
grant execute on function public.get_public_order(text) to anon, authenticated;
