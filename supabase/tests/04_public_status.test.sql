-- Phase 3 · a customer link shows one order and nothing else.
begin;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, email, aud, role) values
  ('a0000000-0000-4000-8000-000000000001', 'owner-p3@example.com', 'authenticated', 'authenticated');

insert into public.businesses (id, name, slug) values
  ('00000000-0000-4000-8000-00000000000a', 'Kedai Tiga', 'kedai-tiga');

insert into public.memberships (business_id, user_id, role, status) values
  ('00000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-000000000001', 'owner', 'active');

-- Lines go in before payment, so the order starts unpaid and new.
insert into public.orders (id, business_id, source, status, payment_status, total_sen, note)
values ('00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-00000000000a',
        'pos', 'new', 'unpaid', 0, 'Tanpa bawang');

insert into public.order_items
  (order_id, business_id, name, price_sen, quantity, options)
values ('00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-00000000000a',
        'Teh Tarik', 250, 2, '[{"name":"Kurang manis","price_delta_sen":0}]');

update public.orders
   set status = 'preparing', payment_status = 'paid'
 where id = '00000000-0000-4000-8000-0000000000e1';

create temporary table order_token as
  select public_token from public.orders where id = '00000000-0000-4000-8000-0000000000e1';
grant select on order_token to anon;

-- Anonymous visitor, as if from a scanned QR code.
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;

select is(
  (public.get_public_order((select public_token from order_token))) ->> 'order_number',
  '1',
  'The link shows the order number'
);
select is(
  (public.get_public_order((select public_token from order_token))) ->> 'status',
  'preparing',
  'The link shows the live status'
);
select is(
  (public.get_public_order((select public_token from order_token))) ->> 'total_sen',
  '500',
  'The link shows the stored total'
);
select is(
  jsonb_array_length((public.get_public_order((select public_token from order_token))) -> 'items'),
  1,
  'The link lists the lines'
);
select is(
  (public.get_public_order((select public_token from order_token))) -> 'items' -> 0 -> 'options' -> 0 ->> 'name',
  'Kurang manis',
  'Add-ons are shown by name'
);

select is(
  (public.get_public_order((select public_token from order_token))) ? 'created_by',
  false,
  'No staff id is exposed'
);
select is(
  (public.get_public_order((select public_token from order_token))) ? 'business_id',
  false,
  'No business id is exposed'
);
select is(
  (public.get_public_order((select public_token from order_token))) ? 'public_token',
  false,
  'The link does not echo the token'
);
select is(
  (select count(*)::int from public.orders),
  0,
  'An anonymous visitor still reads no order rows directly'
);

select is(
  public.get_public_order('00000000000000000000000000000000'),
  null::jsonb,
  'An unknown token returns nothing'
);
select is(
  public.get_public_order(null),
  null::jsonb,
  'A missing token returns nothing'
);

reset role;
select * from finish();
rollback;
