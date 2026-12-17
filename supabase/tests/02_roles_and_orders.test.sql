-- Phase 1 · role limits, the paid gate for table ordering, and the rule that
-- an unpaid customer order never reaches the kitchen.
begin;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;
select no_plan();

-- ---------------------------------------------------------------------------
-- Seed
-- ---------------------------------------------------------------------------
insert into auth.users (id, email, aud, role) values
  ('a0000000-0000-4000-8000-000000000001', 'owner@example.com', 'authenticated', 'authenticated'),
  ('c0000000-0000-4000-8000-000000000003', 'cashier@example.com', 'authenticated', 'authenticated'),
  ('d0000000-0000-4000-8000-000000000004', 'kitchen@example.com', 'authenticated', 'authenticated'),
  ('e0000000-0000-4000-8000-000000000005', 'free@example.com', 'authenticated', 'authenticated');

insert into public.businesses (id, name, slug) values
  ('00000000-0000-4000-8000-00000000000a', 'Kedai Paid', 'kedai-paid'),
  ('00000000-0000-4000-8000-00000000000b', 'Kedai Free', 'kedai-free');

insert into public.subscriptions (business_id, paid_until) values
  ('00000000-0000-4000-8000-00000000000a', now() + interval '30 days'),
  ('00000000-0000-4000-8000-00000000000b', null);

insert into public.memberships (business_id, user_id, role, status) values
  ('00000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-000000000001', 'owner', 'active'),
  ('00000000-0000-4000-8000-00000000000a', 'c0000000-0000-4000-8000-000000000003', 'cashier', 'active'),
  ('00000000-0000-4000-8000-00000000000a', 'd0000000-0000-4000-8000-000000000004', 'kitchen', 'active'),
  ('00000000-0000-4000-8000-00000000000b', 'e0000000-0000-4000-8000-000000000005', 'owner', 'active');

insert into public.menu_items (business_id, name, price_sen) values
  ('00000000-0000-4000-8000-00000000000a', 'Roti Canai', 200);

-- A normal counter order that is already paid.
insert into public.orders (id, business_id, source, status, payment_status, total_sen, created_by)
values ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-00000000000a',
        'pos', 'new', 'paid', 200, 'c0000000-0000-4000-8000-000000000003');

-- A table order from a customer, not yet paid.
insert into public.orders (id, business_id, source, status, payment_status, total_sen)
values ('00000000-0000-4000-8000-0000000000d2', '00000000-0000-4000-8000-00000000000a',
        'table', 'awaiting_payment', 'unpaid', 250);

-- ---------------------------------------------------------------------------
-- Kitchen
-- ---------------------------------------------------------------------------
select set_config(
  'request.jwt.claims',
  '{"sub":"d0000000-0000-4000-8000-000000000004","role":"authenticated","email":"kitchen@example.com","aal":"aal1"}',
  true
);
set local role authenticated;

select is(
  (select count(*)::int from public.orders where id = '00000000-0000-4000-8000-0000000000d2'),
  0,
  'Kitchen cannot see an unpaid table order'
);
select is(
  (select count(*)::int from public.orders where id = '00000000-0000-4000-8000-0000000000d1'),
  1,
  'Kitchen sees a paid counter order'
);
select lives_ok(
  $$ update public.orders set status = 'preparing'
     where id = '00000000-0000-4000-8000-0000000000d1' $$,
  'Kitchen can move an order to preparing'
);
select throws_ok(
  $$ update public.orders set payment_status = 'refunded'
     where id = '00000000-0000-4000-8000-0000000000d1' $$,
  'P0001',
  null,
  'Kitchen cannot change payment status'
);
select throws_ok(
  $$ insert into public.menu_items (business_id, name, price_sen)
     values ('00000000-0000-4000-8000-00000000000a', 'New dish', 300) $$,
  '42501',
  null,
  'Kitchen cannot edit the menu'
);
update public.orders set status = 'new'
where id = '00000000-0000-4000-8000-0000000000d2';

reset role;
select is(
  (select status::text from public.orders where id = '00000000-0000-4000-8000-0000000000d2'),
  'awaiting_payment',
  'Kitchen cannot release a held order to itself'
);
set local role authenticated;

-- ---------------------------------------------------------------------------
-- Cashier
-- ---------------------------------------------------------------------------
select set_config(
  'request.jwt.claims',
  '{"sub":"c0000000-0000-4000-8000-000000000003","role":"authenticated","email":"cashier@example.com","aal":"aal1"}',
  true
);

select is(
  (select count(*)::int from public.orders where id = '00000000-0000-4000-8000-0000000000d2'),
  1,
  'Cashier sees the unpaid table order'
);
select throws_ok(
  $$ update public.orders set status = 'new'
     where id = '00000000-0000-4000-8000-0000000000d2' $$,
  'P0001',
  null,
  'A customer order cannot reach the kitchen before payment'
);
select lives_ok(
  $$ update public.orders set payment_status = 'paid', status = 'new'
     where id = '00000000-0000-4000-8000-0000000000d2' $$,
  'Cashier releases the order after confirming payment'
);

select lives_ok(
  $$ insert into public.orders (business_id, source, total_sen, client_request_id, created_by)
     values ('00000000-0000-4000-8000-00000000000a', 'pos', 200, 'offline-1',
             'c0000000-0000-4000-8000-000000000003') $$,
  'Cashier creates a counter order'
);
select throws_ok(
  $$ insert into public.orders (business_id, source, total_sen, client_request_id, created_by)
     values ('00000000-0000-4000-8000-00000000000a', 'pos', 200, 'offline-1',
             'c0000000-0000-4000-8000-000000000003') $$,
  '23505',
  null,
  'A replayed offline order is rejected by client_request_id'
);
select is(
  (select count(distinct order_number)::int from public.orders
   where business_id = '00000000-0000-4000-8000-00000000000a'),
  3,
  'Every order got its own daily number'
);
delete from public.orders where id = '00000000-0000-4000-8000-0000000000d1';

reset role;
select is(
  (select count(*)::int from public.orders where id = '00000000-0000-4000-8000-0000000000d1'),
  1,
  'Orders can never be deleted'
);
set local role authenticated;
select throws_ok(
  $$ insert into public.gateway_accounts (business_id, provider, vault_secret_id)
     values ('00000000-0000-4000-8000-00000000000a', 'bayarcash', gen_random_uuid()) $$,
  '42501',
  null,
  'Cashier cannot change gateway keys'
);
select is((select count(*)::int from public.audit_log), 0, 'Cashier cannot read the audit log');

-- ---------------------------------------------------------------------------
-- Owner
-- ---------------------------------------------------------------------------
select set_config(
  'request.jwt.claims',
  '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","email":"owner@example.com","aal":"aal1"}',
  true
);

select ok(
  (select count(*) from public.audit_log where action = 'order.payment_changed') > 0,
  'Payment changes are written to the audit log'
);
select throws_ok(
  $$ delete from public.memberships
     where user_id = 'a0000000-0000-4000-8000-000000000001' $$,
  'P0001',
  null,
  'The last owner cannot be removed'
);
select throws_ok(
  $$ update public.businesses set status = 'suspended'
     where id = '00000000-0000-4000-8000-00000000000a' $$,
  'P0001',
  null,
  'Only Dapurly staff can suspend a business'
);

-- ---------------------------------------------------------------------------
-- Free plan cannot use table ordering
-- ---------------------------------------------------------------------------
select set_config(
  'request.jwt.claims',
  '{"sub":"e0000000-0000-4000-8000-000000000005","role":"authenticated","email":"free@example.com","aal":"aal1"}',
  true
);

select is(public.business_plan('00000000-0000-4000-8000-00000000000b'), 'free', 'Free plan is detected');
select throws_ok(
  $$ insert into public.tables (business_id, label)
     values ('00000000-0000-4000-8000-00000000000b', 'T1') $$,
  '42501',
  null,
  'Free plan cannot create tables'
);

reset role;

select * from finish();
rollback;
