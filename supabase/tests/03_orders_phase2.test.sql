-- Phase 2 · counter orders, the kitchen queue and the paid gate.
begin;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;
select no_plan();

-- ---------------------------------------------------------------------------
-- Seed
-- ---------------------------------------------------------------------------
insert into auth.users (id, email, aud, role) values
  ('a0000000-0000-4000-8000-000000000001', 'owner-p2@example.com', 'authenticated', 'authenticated'),
  ('c0000000-0000-4000-8000-000000000003', 'cashier-p2@example.com', 'authenticated', 'authenticated'),
  ('d0000000-0000-4000-8000-000000000004', 'kitchen-p2@example.com', 'authenticated', 'authenticated');

insert into public.businesses (id, name, slug) values
  ('00000000-0000-4000-8000-00000000000a', 'Kedai Fasa Dua', 'kedai-fasa-dua');

insert into public.subscriptions (business_id, paid_until) values
  ('00000000-0000-4000-8000-00000000000a', now() + interval '30 days');

insert into public.memberships (business_id, user_id, role, status) values
  ('00000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-000000000001', 'owner', 'active'),
  ('00000000-0000-4000-8000-00000000000a', 'c0000000-0000-4000-8000-000000000003', 'cashier', 'active'),
  ('00000000-0000-4000-8000-00000000000a', 'd0000000-0000-4000-8000-000000000004', 'kitchen', 'active');

insert into public.menu_categories (id, business_id, name) values
  ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-00000000000a', 'Makanan');

insert into public.menu_items (id, business_id, category_id, name, price_sen) values
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000c1', 'Roti Canai', 200);

-- ---------------------------------------------------------------------------
-- Cashier creates a counter order
-- ---------------------------------------------------------------------------
select set_config(
  'request.jwt.claims',
  '{"sub":"c0000000-0000-4000-8000-000000000003","role":"authenticated","email":"cashier-p2@example.com","aal":"aal1"}',
  true
);
set local role authenticated;

select lives_ok(
  $$ insert into public.orders
       (id, business_id, source, status, payment_status, total_sen, created_by, client_request_id)
     values ('00000000-0000-4000-8000-0000000000e1',
             '00000000-0000-4000-8000-00000000000a',
             'pos', 'new', 'unpaid', 0,
             'c0000000-0000-4000-8000-000000000003', 'req-0001') $$,
  'Cashier can create a counter order'
);

select lives_ok(
  $$ insert into public.order_items
       (order_id, business_id, menu_item_id, name, price_sen, quantity)
     values ('00000000-0000-4000-8000-0000000000e1',
             '00000000-0000-4000-8000-00000000000a',
             '00000000-0000-4000-8000-0000000000b1', 'Roti Canai', 200, 3) $$,
  'Cashier can add a line to the new order'
);

reset role;
select is(
  (select total_sen from public.orders where id = '00000000-0000-4000-8000-0000000000e1'),
  600,
  'The database recalculates the total from the lines'
);
select isnt(
  (select order_number from public.orders where id = '00000000-0000-4000-8000-0000000000e1'),
  null,
  'The order gets a daily number'
);
set local role authenticated;

select throws_ok(
  $$ insert into public.orders
       (business_id, source, status, payment_status, created_by, client_request_id)
     values ('00000000-0000-4000-8000-00000000000a', 'pos', 'new', 'unpaid',
             'c0000000-0000-4000-8000-000000000003', 'req-0001') $$,
  '23505',
  null,
  'A retried order with the same request id is refused'
);

-- ---------------------------------------------------------------------------
-- Kitchen queue
-- ---------------------------------------------------------------------------
select set_config(
  'request.jwt.claims',
  '{"sub":"d0000000-0000-4000-8000-000000000004","role":"authenticated","email":"kitchen-p2@example.com","aal":"aal1"}',
  true
);
set local role authenticated;

select is(
  (select count(*)::int from public.orders where id = '00000000-0000-4000-8000-0000000000e1'),
  1,
  'Kitchen sees an unpaid counter order'
);
select is(
  (select status::text from public.orders where id = '00000000-0000-4000-8000-0000000000e1'),
  'new',
  'The new order sits in the new column'
);

select lives_ok(
  $$ update public.orders set status = 'preparing'
     where id = '00000000-0000-4000-8000-0000000000e1' $$,
  'Kitchen can start an order'
);
select lives_ok(
  $$ update public.orders set status = 'ready'
     where id = '00000000-0000-4000-8000-0000000000e1' $$,
  'Kitchen can mark an order ready'
);
select lives_ok(
  $$ update public.orders set status = 'completed'
     where id = '00000000-0000-4000-8000-0000000000e1' $$,
  'Kitchen can collect an order'
);
select throws_ok(
  $$ update public.orders set status = 'preparing'
     where id = '00000000-0000-4000-8000-0000000000e1' $$,
  'P0001',
  null,
  'A collected order cannot go back to preparing'
);
select throws_ok(
  $$ insert into public.payments
       (business_id, order_id, provider, provider_ref, amount_sen, status)
     values ('00000000-0000-4000-8000-00000000000a',
             '00000000-0000-4000-8000-0000000000e1', 'cash', 'x-1', 600, 'paid') $$,
  '42501',
  null,
  'Kitchen cannot record a payment'
);

-- A customer order is created by the server path, so the owner inserts it here.
reset role;
insert into public.orders (id, business_id, source, status, payment_status, total_sen)
values ('00000000-0000-4000-8000-0000000000e2', '00000000-0000-4000-8000-00000000000a',
        'table', 'awaiting_payment', 'unpaid', 450);
set local role authenticated;

select is(
  (select count(*)::int from public.orders where id = '00000000-0000-4000-8000-0000000000e2'),
  0,
  'Kitchen cannot see the unpaid table order'
);

-- ---------------------------------------------------------------------------
-- Cashier confirms payment
-- ---------------------------------------------------------------------------
select set_config(
  'request.jwt.claims',
  '{"sub":"c0000000-0000-4000-8000-000000000003","role":"authenticated","email":"cashier-p2@example.com","aal":"aal1"}',
  true
);
set local role authenticated;

select is(
  (select count(*)::int from public.orders where id = '00000000-0000-4000-8000-0000000000e2'),
  1,
  'Cashier sees the unpaid table order'
);

select throws_ok(
  $$ update public.orders set status = 'new'
     where id = '00000000-0000-4000-8000-0000000000e2' $$,
  'P0001',
  null,
  'An unpaid customer order cannot reach the kitchen'
);

select lives_ok(
  $$ update public.orders set payment_status = 'paid', status = 'new'
     where id = '00000000-0000-4000-8000-0000000000e2' $$,
  'Cashier releases the table order after payment'
);
select lives_ok(
  $$ insert into public.payments
       (business_id, order_id, provider, provider_ref, amount_sen, status)
     values ('00000000-0000-4000-8000-00000000000a',
             '00000000-0000-4000-8000-0000000000e2', 'cash', 'cash-e2', 450, 'paid') $$,
  'Cashier can record a cash payment'
);

select throws_ok(
  $$ insert into public.order_items (order_id, business_id, name, price_sen, quantity)
     values ('00000000-0000-4000-8000-0000000000e2',
             '00000000-0000-4000-8000-00000000000a', 'Late line', 100, 1) $$,
  'P0001',
  null,
  'Lines of a paid order cannot change'
);

-- The kitchen now sees the released order.
select set_config(
  'request.jwt.claims',
  '{"sub":"d0000000-0000-4000-8000-000000000004","role":"authenticated","email":"kitchen-p2@example.com","aal":"aal1"}',
  true
);
set local role authenticated;

select is(
  (select count(*)::int from public.orders where id = '00000000-0000-4000-8000-0000000000e2'),
  1,
  'The paid table order is now on the kitchen board'
);

-- ---------------------------------------------------------------------------
-- Realtime channel topic helper
-- ---------------------------------------------------------------------------
reset role;
select is(
  public.topic_business_id('business:00000000-0000-4000-8000-00000000000a'),
  '00000000-0000-4000-8000-00000000000a'::uuid,
  'A business topic maps to its business id'
);
select is(
  public.topic_business_id('other:123'),
  null::uuid,
  'A topic that is not a business topic maps to null'
);

-- ---------------------------------------------------------------------------
-- Removing a whole business removes its memberships without a false error
-- ---------------------------------------------------------------------------
reset role;
select lives_ok(
  $$ insert into public.businesses (id, name, slug)
     values ('00000000-0000-4000-8000-0000000000ff', 'Sementara', 'sementara-shop') $$,
  'A temporary business is created'
);
select lives_ok(
  $$ insert into public.memberships (business_id, user_id, role, status)
     values ('00000000-0000-4000-8000-0000000000ff',
             'a0000000-0000-4000-8000-000000000001', 'owner', 'active') $$,
  'The temporary business gets an owner'
);
select lives_ok(
  $$ delete from public.businesses where id = '00000000-0000-4000-8000-0000000000ff' $$,
  'Deleting the business also removes its memberships'
);
select is(
  (select count(*)::int from public.businesses where id = '00000000-0000-4000-8000-0000000000ff'),
  0,
  'The business is gone'
);

reset role;
select * from finish();
rollback;
