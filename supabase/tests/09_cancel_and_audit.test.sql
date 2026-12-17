-- Cancel an order, cash refunds, and the audit log rows.
begin;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;
select no_plan();

-- ---------------------------------------------------------------------------
-- Seed
-- ---------------------------------------------------------------------------
insert into auth.users (id, email, aud, role) values
  ('a0000000-0000-4000-8000-0000000000a1', 'owner-audit@example.com', 'authenticated', 'authenticated'),
  ('b0000000-0000-4000-8000-0000000000a2', 'cashier-audit@example.com', 'authenticated', 'authenticated'),
  ('c0000000-0000-4000-8000-0000000000a3', 'kitchen-audit@example.com', 'authenticated', 'authenticated');

insert into public.businesses (id, name, slug) values
  ('00000000-0000-4000-8000-0000000000aa', 'Kedai Audit', 'kedai-audit');

insert into public.subscriptions (business_id, paid_until) values
  ('00000000-0000-4000-8000-0000000000aa', now() + interval '30 days');

insert into public.memberships (business_id, user_id, role, status) values
  ('00000000-0000-4000-8000-0000000000aa', 'a0000000-0000-4000-8000-0000000000a1', 'owner', 'active'),
  ('00000000-0000-4000-8000-0000000000aa', 'b0000000-0000-4000-8000-0000000000a2', 'cashier', 'active'),
  ('00000000-0000-4000-8000-0000000000aa', 'c0000000-0000-4000-8000-0000000000a3', 'kitchen', 'active');

insert into public.menu_items (id, business_id, name, price_sen) values
  ('00000000-0000-4000-8000-0000000000b9', '00000000-0000-4000-8000-0000000000aa', 'Nasi Lemak', 500);

-- Order 1: unpaid, still on the kitchen board.
insert into public.orders (id, business_id, source, status, payment_status, created_by) values
  ('00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000aa',
   'pos', 'new', 'unpaid', 'a0000000-0000-4000-8000-0000000000a1');

-- Order 2: paid with cash.
insert into public.orders (id, business_id, source, status, payment_status, created_by) values
  ('00000000-0000-4000-8000-0000000000e2', '00000000-0000-4000-8000-0000000000aa',
   'pos', 'new', 'paid', 'a0000000-0000-4000-8000-0000000000a1');

insert into public.payments (business_id, order_id, provider, provider_ref, amount_sen, status) values
  ('00000000-0000-4000-8000-0000000000aa', '00000000-0000-4000-8000-0000000000e2',
   'cash', 'cancel-test-cash', 500, 'paid');

-- Order 3: already collected.
insert into public.orders (id, business_id, source, status, payment_status, created_by) values
  ('00000000-0000-4000-8000-0000000000e3', '00000000-0000-4000-8000-0000000000aa',
   'pos', 'completed', 'paid', 'a0000000-0000-4000-8000-0000000000a1');

-- ---------------------------------------------------------------------------
-- Owner cancels an unpaid order, with a reason
-- ---------------------------------------------------------------------------
select set_config(
  'request.jwt.claims',
  '{"sub":"a0000000-0000-4000-8000-0000000000a1","role":"authenticated","email":"owner-audit@example.com","aal":"aal1"}',
  true
);
set local role authenticated;

select lives_ok(
  $$ select public.cancel_order('00000000-0000-4000-8000-0000000000e1', 'Customer left') $$,
  'The owner can cancel an unpaid order'
);

reset role;

select is(
  (select status from public.orders where id = '00000000-0000-4000-8000-0000000000e1'),
  'cancelled',
  'The cancelled order leaves the kitchen board'
);
select is(
  (select cancel_reason from public.orders where id = '00000000-0000-4000-8000-0000000000e1'),
  'Customer left',
  'The reason is saved'
);
select ok(
  exists (
    select 1 from public.audit_log
    where business_id = '00000000-0000-4000-8000-0000000000aa'
      and action = 'order.cancelled'
      and target_id = '00000000-0000-4000-8000-0000000000e1'
      and details ->> 'reason' = 'Customer left'
  ),
  'The cancel is written to the audit log with the reason'
);
select ok(
  exists (
    select 1 from public.audit_log
    where business_id = '00000000-0000-4000-8000-0000000000aa'
      and action = 'order.created'
      and target_id = '00000000-0000-4000-8000-0000000000e1'
  ),
  'A new order is written to the audit log'
);
select is(
  (select details ->> 'actor_email' from public.audit_log
   where action = 'order.cancelled' and target_id = '00000000-0000-4000-8000-0000000000e1'),
  'owner-audit@example.com',
  'The audit row names the person who did it'
);

-- ---------------------------------------------------------------------------
-- A paid cash order is refunded in the same step
-- ---------------------------------------------------------------------------
set local role authenticated;

select lives_ok(
  $$ select public.cancel_order('00000000-0000-4000-8000-0000000000e2', 'Wrong dish') $$,
  'A cash-paid order can be cancelled'
);

reset role;

select is(
  (select payment_status from public.orders where id = '00000000-0000-4000-8000-0000000000e2'),
  'refunded',
  'The order is marked refunded'
);
select is(
  (select status from public.payments where provider_ref = 'cancel-test-cash'),
  'refunded',
  'The cash payment is marked refunded'
);

-- ---------------------------------------------------------------------------
-- A collected order cannot be cancelled
-- ---------------------------------------------------------------------------
set local role authenticated;

select throws_ok(
  $$ select public.cancel_order('00000000-0000-4000-8000-0000000000e3', null) $$,
  'A collected order cannot be cancelled',
  'A collected order stays as it is'
);

-- ---------------------------------------------------------------------------
-- The kitchen cannot cancel
-- ---------------------------------------------------------------------------
reset role;
select set_config(
  'request.jwt.claims',
  '{"sub":"c0000000-0000-4000-8000-0000000000a3","role":"authenticated","email":"kitchen-audit@example.com","aal":"aal1"}',
  true
);
set local role authenticated;

select throws_ok(
  $$ select public.cancel_order('00000000-0000-4000-8000-0000000000e2', null) $$,
  'You cannot cancel this order',
  'A kitchen account cannot cancel an order'
);

-- ---------------------------------------------------------------------------
-- Menu item changes are logged
-- ---------------------------------------------------------------------------
reset role;
select set_config(
  'request.jwt.claims',
  '{"sub":"a0000000-0000-4000-8000-0000000000a1","role":"authenticated","email":"owner-audit@example.com","aal":"aal1"}',
  true
);
set local role authenticated;

update public.menu_items set price_sen = 650 where id = '00000000-0000-4000-8000-0000000000b9';

reset role;

select ok(
  exists (
    select 1 from public.audit_log
    where business_id = '00000000-0000-4000-8000-0000000000aa'
      and action = 'menu.item.updated'
      and target_id = '00000000-0000-4000-8000-0000000000b9'
      and details -> 'from' ->> 'price_sen' = '500'
      and details -> 'to' ->> 'price_sen' = '650'
  ),
  'A menu price change is written to the audit log'
);

select * from finish();
rollback;
