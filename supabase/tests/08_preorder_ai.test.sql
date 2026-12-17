-- Phase 6 · pre-order pickup and the AI import quota.
begin;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;
select no_plan();

-- ---------------------------------------------------------------------------
-- Seed: one paid shop with pickup on, one free shop
-- ---------------------------------------------------------------------------
insert into auth.users (id, email, aud, role) values
  ('a0000000-0000-4000-8000-000000000006', 'owner-p6@example.com', 'authenticated', 'authenticated'),
  ('d0000000-0000-4000-8000-000000000006', 'kitchen-p6@example.com', 'authenticated', 'authenticated');

insert into public.businesses (id, name, slug) values
  ('00000000-0000-4000-8000-00000000000c', 'Kedai Fasa Enam', 'kedai-fasa-enam'),
  ('00000000-0000-4000-8000-00000000000d', 'Kedai Percuma Enam', 'kedai-percuma-enam');

insert into public.subscriptions (business_id, paid_until) values
  ('00000000-0000-4000-8000-00000000000c', now() + interval '30 days');

insert into public.memberships (business_id, user_id, role, status) values
  ('00000000-0000-4000-8000-00000000000c', 'a0000000-0000-4000-8000-000000000006', 'owner', 'active'),
  ('00000000-0000-4000-8000-00000000000c', 'd0000000-0000-4000-8000-000000000006', 'kitchen', 'active'),
  ('00000000-0000-4000-8000-00000000000d', 'a0000000-0000-4000-8000-000000000006', 'owner', 'active');

insert into public.menu_categories (id, business_id, name) values
  ('00000000-0000-4000-8000-0000000000c6', '00000000-0000-4000-8000-00000000000c', 'Makanan');

insert into public.menu_items (id, business_id, category_id, name, price_sen) values
  ('00000000-0000-4000-8000-0000000000b6', '00000000-0000-4000-8000-00000000000c',
   '00000000-0000-4000-8000-0000000000c6', 'Nasi Lemak', 650),
  ('00000000-0000-4000-8000-0000000000b7', '00000000-0000-4000-8000-00000000000c',
   '00000000-0000-4000-8000-0000000000c6', 'Mee Goreng', 700);

insert into public.item_options (id, business_id, menu_item_id, name, price_delta_sen) values
  ('00000000-0000-4000-8000-0000000000f6', '00000000-0000-4000-8000-00000000000c',
   '00000000-0000-4000-8000-0000000000b6', 'Telur mata', 100);

-- A wide window, so the test does not depend on the hour it runs.
insert into public.preorder_settings
  (business_id, is_enabled, open_time, last_order_time, lead_minutes, max_days)
values
  ('00000000-0000-4000-8000-00000000000c', true, '00:00', '23:45', 15, 3);

-- Payment keys: pickup orders are paid online, so the shop needs them.
select set_config(
  'request.jwt.claims',
  '{"sub":"a0000000-0000-4000-8000-000000000006","role":"authenticated","email":"owner-p6@example.com","aal":"aal1"}',
  true
);
set local role authenticated;
select lives_ok(
  $$ select public.set_gateway_credentials(
       '00000000-0000-4000-8000-00000000000c', 'pat-six', 'portal-six', 'secret-six') $$,
  'The owner saves pickup payment keys'
);
select lives_ok(
  $$ select public.set_preorder_settings(
       '00000000-0000-4000-8000-00000000000c', true, '00:00', '23:45', 15, 3) $$,
  'The owner saves the pickup window'
);
reset role;

select set_config('test.first_slot', (public.get_pickup_slots('kedai-fasa-enam')) ->> 0, true);

-- ---------------------------------------------------------------------------
-- The public pickup page
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;

select is(
  (public.get_public_menu('kedai-fasa-enam')) ->> 'business_name',
  'Kedai Fasa Enam',
  'The slug names its shop'
);
select is(
  (public.get_public_menu('kedai-fasa-enam')) ->> 'preorder_enabled',
  'true',
  'The pickup page says pickup is on'
);
select is(
  (public.get_public_menu('kedai-fasa-enam')) ->> 'online_payment',
  'true',
  'The pickup page says online payment is on'
);
select is(
  jsonb_array_length((public.get_public_menu('kedai-fasa-enam')) -> 'items'),
  2,
  'The pickup page lists the active items'
);
select is(
  public.get_public_menu('kedai-tiada'),
  null,
  'An unknown slug returns nothing'
);
select is(
  public.get_public_menu('kedai-percuma-enam'),
  null,
  'A free plan slug returns nothing'
);
select ok(
  jsonb_array_length(public.get_pickup_slots('kedai-fasa-enam')) > 0,
  'The paid shop offers pickup slots'
);
select is(
  jsonb_array_length(public.get_pickup_slots('kedai-percuma-enam')),
  0,
  'A free plan shop offers no slots'
);
select ok(
  not exists (
    select 1
    from jsonb_array_elements_text(public.get_pickup_slots('kedai-fasa-enam')) as slot(value)
    where (slot.value)::timestamptz < now() + interval '15 minutes'
       or extract(minute from ((slot.value)::timestamptz at time zone 'Asia/Kuala_Lumpur'))::int % 15 <> 0
  ),
  'Every slot is in the future and on a 15-minute step'
);

-- ---------------------------------------------------------------------------
-- Placing a pickup order
-- ---------------------------------------------------------------------------
select set_config(
  'test.pickup_token',
  (public.place_pickup_order(
     'kedai-fasa-enam',
     '[{"menu_item_id":"00000000-0000-4000-8000-0000000000b6","quantity":2,
        "option_ids":["00000000-0000-4000-8000-0000000000f6"]},
       {"menu_item_id":"00000000-0000-4000-8000-0000000000b7","quantity":1}]',
     current_setting('test.first_slot')::timestamptz,
     'Aina',
     '012-345 6789',
     'No sambal, please',
     'pickup-req-0001')) ->> 'order_token',
  true
);

select is(
  length(current_setting('test.pickup_token')),
  32,
  'A customer can place a pickup order'
);

reset role;

select is(
  (select total_sen from public.orders where client_request_id = 'pickup-req-0001'),
  2200,
  'The pickup total comes from the menu'
);
select is(
  (select status || ':' || payment_status || ':' || source || ':' || customer_name
   from public.orders where client_request_id = 'pickup-req-0001'),
  'awaiting_payment:unpaid:preorder:Aina',
  'A pickup order starts held, unpaid and named'
);
select is(
  (select pickup_at from public.orders where client_request_id = 'pickup-req-0001'),
  current_setting('test.first_slot')::timestamptz,
  'The pickup time is stored'
);

select is(
  (public.place_pickup_order(
     'kedai-fasa-enam',
     '[{"menu_item_id":"00000000-0000-4000-8000-0000000000b6","quantity":1}]',
     current_setting('test.first_slot')::timestamptz,
     'Aina', null, null, 'pickup-req-0001')) ->> 'order_token',
  current_setting('test.pickup_token'),
  'A repeated request id returns the first order'
);

select throws_ok(
  $$ select public.place_pickup_order(
       'kedai-fasa-enam',
       '[{"menu_item_id":"00000000-0000-4000-8000-0000000000b7","quantity":1}]',
       (current_setting('test.first_slot')::timestamptz + interval '7 minutes'),
       'Aina', null, null, null) $$,
  null, null,
  'An off-step pickup time is refused'
);

select throws_ok(
  $$ select public.place_pickup_order(
       'kedai-fasa-enam',
       '[{"menu_item_id":"00000000-0000-4000-8000-0000000000b7","quantity":1}]',
       current_setting('test.first_slot')::timestamptz,
       '  ', null, null, null) $$,
  null, null,
  'A pickup order needs a name'
);

select throws_ok(
  $$ select public.place_pickup_order(
       'kedai-fasa-enam',
       '[{"menu_item_id":"00000000-0000-4000-8000-0000000000b7","quantity":1}]',
       current_setting('test.first_slot')::timestamptz,
       'Aina', 'not a phone', null, null) $$,
  null, null,
  'A bad phone number is refused'
);

select throws_ok(
  $$ select public.place_pickup_order(
       'kedai-percuma-enam',
       '[{"menu_item_id":"00000000-0000-4000-8000-0000000000b7","quantity":1}]',
       current_setting('test.first_slot')::timestamptz,
       'Aina', null, null, null) $$,
  null, null,
  'A free plan shop cannot take pickup orders'
);

-- Pickup off: the page and the order both close.
update public.preorder_settings set is_enabled = false
where business_id = '00000000-0000-4000-8000-00000000000c';

select is(
  jsonb_array_length(public.get_pickup_slots('kedai-fasa-enam')),
  0,
  'Pickup off means no slots'
);
select throws_ok(
  $$ select public.place_pickup_order(
       'kedai-fasa-enam',
       '[{"menu_item_id":"00000000-0000-4000-8000-0000000000b7","quantity":1}]',
       current_setting('test.first_slot')::timestamptz,
       'Aina', null, null, null) $$,
  null, null,
  'Pickup off refuses a new pickup order'
);

update public.preorder_settings set is_enabled = true
where business_id = '00000000-0000-4000-8000-00000000000c';

-- ---------------------------------------------------------------------------
-- The kitchen never sees an unpaid pickup order
-- ---------------------------------------------------------------------------
select set_config(
  'request.jwt.claims',
  '{"sub":"d0000000-0000-4000-8000-000000000006","role":"authenticated","email":"kitchen-p6@example.com","aal":"aal1"}',
  true
);
set local role authenticated;

select is(
  (select count(*) from public.orders
   where business_id = '00000000-0000-4000-8000-00000000000c'
     and status = 'awaiting_payment'),
  0::bigint,
  'The kitchen cannot select an unpaid pickup order'
);

reset role;

select throws_ok(
  $$ update public.orders set status = 'new' where client_request_id = 'pickup-req-0001' $$,
  null, null,
  'No role can push an unpaid pickup order to the kitchen'
);

-- ---------------------------------------------------------------------------
-- AI import quota
-- ---------------------------------------------------------------------------
select set_config(
  'request.jwt.claims',
  '{"sub":"a0000000-0000-4000-8000-000000000006","role":"authenticated","email":"owner-p6@example.com","aal":"aal1"}',
  true
);
set local role authenticated;

select is(
  public.ai_import_remaining('00000000-0000-4000-8000-00000000000c'),
  5,
  'A Pro shop starts with five AI imports'
);
select is(
  public.reserve_ai_import('00000000-0000-4000-8000-00000000000c'),
  4,
  'One reserve leaves four imports'
);
select is(
  public.ai_import_remaining('00000000-0000-4000-8000-00000000000c'),
  4,
  'The counter went down by one'
);

select public.reserve_ai_import('00000000-0000-4000-8000-00000000000c');
select public.reserve_ai_import('00000000-0000-4000-8000-00000000000c');
select public.reserve_ai_import('00000000-0000-4000-8000-00000000000c');
select public.reserve_ai_import('00000000-0000-4000-8000-00000000000c');

select is(
  public.ai_import_remaining('00000000-0000-4000-8000-00000000000c'),
  0,
  'Five imports are used up'
);
select throws_ok(
  $$ select public.reserve_ai_import('00000000-0000-4000-8000-00000000000c') $$,
  null, null,
  'A sixth import is refused'
);

select ok(
  not has_function_privilege('authenticated', 'public.refund_ai_import(uuid)', 'execute'),
  'A browser cannot give an import back'
);
select ok(
  not has_function_privilege('anon', 'public.reserve_ai_import(uuid)', 'execute'),
  'An anonymous visitor cannot take an import'
);

reset role;

select is(
  public.ai_import_remaining('00000000-0000-4000-8000-00000000000c'),
  0,
  'The service role sees the used count'
);
select lives_ok(
  $$ select public.refund_ai_import('00000000-0000-4000-8000-00000000000c') $$,
  'The service role gives a failed import back'
);
select is(
  public.ai_import_remaining('00000000-0000-4000-8000-00000000000c'),
  1,
  'The given-back import is available again'
);

-- Free plan: one import a month.
select set_config(
  'request.jwt.claims',
  '{"sub":"a0000000-0000-4000-8000-000000000006","role":"authenticated","email":"owner-p6@example.com","aal":"aal1"}',
  true
);
set local role authenticated;
select is(
  public.ai_import_remaining('00000000-0000-4000-8000-00000000000d'),
  1,
  'A free shop has one AI import a month'
);
reset role;

-- Kitchen accounts may not import.
select set_config(
  'request.jwt.claims',
  '{"sub":"d0000000-0000-4000-8000-000000000006","role":"authenticated","email":"kitchen-p6@example.com","aal":"aal1"}',
  true
);
set local role authenticated;
select throws_ok(
  $$ select public.reserve_ai_import('00000000-0000-4000-8000-00000000000c') $$,
  '42501', null,
  'A kitchen account cannot import a menu'
);
reset role;

-- ---------------------------------------------------------------------------
-- Status page shows the pickup time
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;

select is(
  ((public.get_public_order(current_setting('test.pickup_token'))) ->> 'pickup_at')::timestamptz,
  current_setting('test.first_slot')::timestamptz,
  'The status page shows the pickup time'
);

reset role;

select * from finish();
rollback;
