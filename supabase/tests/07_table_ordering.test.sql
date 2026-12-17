-- Phase 5 · table ordering, held orders and gateway payment release.
begin;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;
select no_plan();

-- ---------------------------------------------------------------------------
-- Seed: one paid business with a table, and one free business
-- ---------------------------------------------------------------------------
insert into auth.users (id, email, aud, role) values
  ('a0000000-0000-4000-8000-000000000001', 'owner-p5@example.com', 'authenticated', 'authenticated'),
  ('d0000000-0000-4000-8000-000000000005', 'kitchen-p5@example.com', 'authenticated', 'authenticated');

insert into public.businesses (id, name, slug) values
  ('00000000-0000-4000-8000-00000000000a', 'Kedai Fasa Lima', 'kedai-fasa-lima'),
  ('00000000-0000-4000-8000-00000000000b', 'Kedai Percuma', 'kedai-percuma');

insert into public.subscriptions (business_id, paid_until) values
  ('00000000-0000-4000-8000-00000000000a', now() + interval '30 days');

insert into public.memberships (business_id, user_id, role, status) values
  ('00000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-000000000001', 'owner', 'active'),
  ('00000000-0000-4000-8000-00000000000a', 'd0000000-0000-4000-8000-000000000005', 'kitchen', 'active'),
  ('00000000-0000-4000-8000-00000000000b', 'a0000000-0000-4000-8000-000000000001', 'owner', 'active');

insert into public.menu_categories (id, business_id, name) values
  ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-00000000000a', 'Minuman');

insert into public.menu_items (id, business_id, category_id, name, price_sen) values
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000c1', 'Teh Tarik', 500),
  ('00000000-0000-4000-8000-0000000000b2', '00000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000c1', 'Kopi', 400),
  ('00000000-0000-4000-8000-0000000000b3', '00000000-0000-4000-8000-00000000000b',
   null, 'Air', 100);

insert into public.item_options (id, business_id, menu_item_id, name, price_delta_sen) values
  ('00000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000b1', 'Kurang manis', 50),
  ('00000000-0000-4000-8000-0000000000f2', '00000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000b2', 'Panas', 0);

insert into public.tables (id, business_id, label, token) values
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-00000000000a',
   'Meja 1', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');

-- ---------------------------------------------------------------------------
-- Anonymous customer reads the menu through the table token
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;

select is(
  (public.get_table_menu('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')) ->> 'table_label',
  'Meja 1',
  'The QR token names its table'
);
select is(
  jsonb_array_length((public.get_table_menu('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')) -> 'items'),
  2,
  'The QR menu lists the active items'
);
select is(
  (public.get_table_menu('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')) ->> 'online_payment',
  'false',
  'No gateway key means no online payment'
);
select is(
  public.get_table_menu('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'),
  null,
  'An unknown table token returns nothing'
);
select is(
  public.get_table_menu(null),
  null,
  'A missing table token returns nothing'
);

-- Free plan: the same page must be closed.
select is(
  public.get_table_menu((select token from public.tables
                         where business_id = '00000000-0000-4000-8000-00000000000b')),
  null,
  'A free plan table token returns nothing'
);

-- ---------------------------------------------------------------------------
-- The customer places an order
-- ---------------------------------------------------------------------------
select lives_ok(
  $$ select public.place_table_order(
       'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
       '[{"menu_item_id":"00000000-0000-4000-8000-0000000000b1","quantity":2,
          "option_ids":["00000000-0000-4000-8000-0000000000f1"],"note":"no straw"},
         {"menu_item_id":"00000000-0000-4000-8000-0000000000b2","quantity":1}]',
       'Birthday, please hurry',
       'table-req-0001'
     ) $$,
  'A customer can place a table order'
);

reset role;

select is(
  (select total_sen from public.orders
   where business_id = '00000000-0000-4000-8000-00000000000a'
     and client_request_id = 'table-req-0001'),
  1500,
  'The total comes from the menu, not the client'
);
select is(
  (select price_sen from public.order_items oi
   join public.orders o on o.id = oi.order_id
   where o.client_request_id = 'table-req-0001' and oi.quantity = 2),
  550,
  'An option price is added and stored in the line'
);
select is(
  (select status || ':' || payment_status || ':' || source from public.orders
   where client_request_id = 'table-req-0001'),
  'awaiting_payment:unpaid:table',
  'A table order starts held and unpaid'
);

-- Same request id, no second order.
select is(
  (public.place_table_order(
     'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
     '[{"menu_item_id":"00000000-0000-4000-8000-0000000000b1","quantity":2}]',
     null, 'table-req-0001')) ->> 'order_number',
  (select order_number::text from public.orders where client_request_id = 'table-req-0001'),
  'A repeated request id returns the first order'
);

select throws_ok(
  $$ select public.place_table_order(
       'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
       '[{"menu_item_id":"00000000-0000-4000-8000-0000000000b3","quantity":1}]',
       null, null) $$,
  null, null,
  'An item from another business is refused'
);

select throws_ok(
  $$ select public.place_table_order(
       'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
       '[{"menu_item_id":"00000000-0000-4000-8000-0000000000b1","quantity":1,
          "option_ids":["00000000-0000-4000-8000-0000000000f2"]}]',
       null, null) $$,
  null, null,
  'An option that belongs to another item is refused'
);

select throws_ok(
  $$ select public.place_table_order(
       'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
       '[{"menu_item_id":"00000000-0000-4000-8000-0000000000b1","quantity":0}]',
       null, null) $$,
  null, null,
  'A zero quantity is refused'
);

select throws_ok(
  $$ select public.place_table_order('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', '[]'::jsonb, null, null) $$,
  null, null,
  'An empty order is refused'
);

-- ---------------------------------------------------------------------------
-- The kitchen cannot see the held order, and no cashier action is needed
-- ---------------------------------------------------------------------------
select set_config(
  'request.jwt.claims',
  '{"sub":"d0000000-0000-4000-8000-000000000005","role":"authenticated","email":"kitchen-p5@example.com","aal":"aal1"}',
  true
);
set local role authenticated;

select is(
  (select count(*) from public.orders
   where business_id = '00000000-0000-4000-8000-00000000000a'
     and status = 'awaiting_payment'),
  0::bigint,
  'The kitchen cannot select an unpaid table order'
);

-- RLS filters the row out, so the update touches nothing.
update public.orders set status = 'new'
 where business_id = '00000000-0000-4000-8000-00000000000a'
   and client_request_id = 'table-req-0001';

reset role;

select is(
  (select status from public.orders where client_request_id = 'table-req-0001'),
  'awaiting_payment',
  'No role can push an unpaid table order to the kitchen'
);

-- ---------------------------------------------------------------------------
-- Payment arrives from the gateway function (service role path)
-- ---------------------------------------------------------------------------
create temporary table held_order as
  select id, business_id, total_sen, public_token
  from public.orders
  where client_request_id = 'table-req-0001';

insert into public.payments (business_id, order_id, provider, provider_ref, amount_sen, status)
select business_id, id, 'bayarcash', 'ord_test_0001', total_sen, 'pending'
from held_order;

-- The real callback carries no user token: PostgREST sees service_role.
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

select lives_ok(
  $$ select public.apply_order_payment('ord_test_0001', '{"status":"3","transaction_id":"TX-1"}'::jsonb) $$,
  'A verified gateway result is applied'
);

select is(
  (select status from public.payments where provider_ref = 'ord_test_0001'),
  'paid',
  'The payment row is paid'
);

select is(
  (select status || ':' || payment_status from public.orders
   where client_request_id = 'table-req-0001'),
  'new:paid',
  'The order is released to the kitchen after payment'
);

-- Replay of the same callback changes nothing.
select lives_ok(
  $$ select public.apply_order_payment('ord_test_0001', '{"status":"3","transaction_id":"TX-1"}'::jsonb) $$,
  'A replayed callback does not fail'
);

select is(
  (select count(*) from public.payments where provider_ref = 'ord_test_0001'),
  1::bigint,
  'A replayed callback does not create a second payment'
);

-- The kitchen now sees it.
select set_config(
  'request.jwt.claims',
  '{"sub":"d0000000-0000-4000-8000-000000000005","role":"authenticated","email":"kitchen-p5@example.com","aal":"aal1"}',
  true
);
set local role authenticated;

select is(
  (select count(*) from public.orders
   where business_id = '00000000-0000-4000-8000-00000000000a'
     and client_request_id = 'table-req-0001'),
  1::bigint,
  'The kitchen sees the order once it is paid'
);

reset role;

-- A failed payment keeps the order held.
insert into public.payments (business_id, order_id, provider, provider_ref, amount_sen, status)
select business_id, id, 'bayarcash', 'ord_test_0002', total_sen, 'pending'
from held_order;

select lives_ok(
  $$ select public.fail_order_payment('ord_test_0002', '{"status":"2"}'::jsonb) $$,
  'A failed gateway result is recorded'
);
select is(
  (select status from public.payments where provider_ref = 'ord_test_0002'),
  'failed',
  'The failed payment is marked failed'
);
select is(
  (select status from public.orders where client_request_id = 'table-req-0001'),
  'new',
  'A failed second payment does not change the paid order'
);

-- ---------------------------------------------------------------------------
-- Gateway keys: owner only, paid plan only, never readable by the browser
-- ---------------------------------------------------------------------------
select set_config(
  'request.jwt.claims',
  '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","email":"owner-p5@example.com","aal":"aal1"}',
  true
);
set local role authenticated;

select throws_ok(
  $$ select public.set_gateway_credentials(
       '00000000-0000-4000-8000-00000000000b', 'pat', 'portal', 'secret') $$,
  null, null,
  'A free plan business cannot save gateway keys'
);

select lives_ok(
  $$ select public.set_gateway_credentials(
       '00000000-0000-4000-8000-00000000000a', 'pat-value', 'portal-value', 'secret-value') $$,
  'A paid plan owner can save gateway keys'
);

select is(public.gateway_configured('00000000-0000-4000-8000-00000000000a'), true,
  'The owner can see that keys exist');

select ok(
  not has_function_privilege('anon', 'public.get_gateway_credentials(uuid)', 'execute'),
  'An anonymous visitor cannot call the secret reader'
);
select ok(
  not has_function_privilege('authenticated', 'public.get_gateway_credentials(uuid)', 'execute'),
  'A signed-in browser cannot read the gateway secret'
);

reset role;

select is(
  (public.get_gateway_credentials('00000000-0000-4000-8000-00000000000a')) ->> 'pat',
  'pat-value',
  'The service role can read the keys it needs'
);

-- ---------------------------------------------------------------------------
-- Status page additions
-- ---------------------------------------------------------------------------
select is(
  (public.get_public_order((select public_token from held_order))) ->> 'table_label',
  'Meja 1',
  'The status page shows the table label'
);
select is(
  (public.get_public_order((select public_token from held_order))) ->> 'online_payment',
  'false',
  'A paid order offers no second payment'
);

select * from finish();
rollback;
