-- Phase 1 done criterion: business A cannot read or change business B.
begin;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;
select no_plan();

-- ---------------------------------------------------------------------------
-- Seed: two tenants, one order each, as the database owner.
-- ---------------------------------------------------------------------------
insert into auth.users (id, email, aud, role) values
  ('a0000000-0000-4000-8000-000000000001', 'owner-a@example.com', 'authenticated', 'authenticated'),
  ('b0000000-0000-4000-8000-000000000002', 'owner-b@example.com', 'authenticated', 'authenticated');

insert into public.businesses (id, name, slug) values
  ('00000000-0000-4000-8000-00000000000a', 'Kedai A', 'kedai-a'),
  ('00000000-0000-4000-8000-00000000000b', 'Kedai B', 'kedai-b');

insert into public.subscriptions (business_id) values
  ('00000000-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-00000000000b');

insert into public.memberships (business_id, user_id, role, status) values
  ('00000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-000000000001', 'owner', 'active'),
  ('00000000-0000-4000-8000-00000000000b', 'b0000000-0000-4000-8000-000000000002', 'owner', 'active');

insert into public.menu_categories (id, business_id, name) values
  ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-00000000000a', 'Rice'),
  ('00000000-0000-4000-8000-0000000000c2', '00000000-0000-4000-8000-00000000000b', 'Noodles');

insert into public.menu_items (business_id, category_id, name, price_sen) values
  ('00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'Nasi Lemak', 650),
  ('00000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000c2', 'Mee Goreng', 700);

insert into public.orders (business_id, source, status, payment_status, total_sen, created_by) values
  ('00000000-0000-4000-8000-00000000000a', 'pos', 'new', 'unpaid', 650,
   'a0000000-0000-4000-8000-000000000001'),
  ('00000000-0000-4000-8000-00000000000b', 'pos', 'new', 'unpaid', 700,
   'b0000000-0000-4000-8000-000000000002');

-- ---------------------------------------------------------------------------
-- Owner A
-- ---------------------------------------------------------------------------
select set_config(
  'request.jwt.claims',
  '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","email":"owner-a@example.com","aal":"aal1"}',
  true
);
set local role authenticated;

select is((select count(*)::int from public.businesses), 1, 'A sees exactly one business');
select is((select slug::text from public.businesses), 'kedai-a', 'A sees only its own business');
select is(
  (select count(*)::int from public.businesses where id = '00000000-0000-4000-8000-00000000000b'),
  0,
  'A cannot see business B'
);
select is(
  (select count(*)::int from public.menu_items where business_id = '00000000-0000-4000-8000-00000000000b'),
  0,
  'A cannot read B menu items'
);
select is(
  (select count(*)::int from public.orders where business_id = '00000000-0000-4000-8000-00000000000b'),
  0,
  'A cannot read B orders'
);
select is((select count(*)::int from public.memberships), 1, 'A sees only its own membership');

select throws_ok(
  $$ insert into public.businesses (name, slug) values ('Ghost', 'ghost-shop') $$,
  '42501',
  null,
  'No client can insert a business directly'
);

select throws_ok(
  $$ insert into public.menu_items (business_id, name, price_sen)
     values ('00000000-0000-4000-8000-00000000000b', 'Hijack', 100) $$,
  '42501',
  null,
  'A cannot insert a menu item into business B'
);

update public.businesses set name = 'Stolen'
where id = '00000000-0000-4000-8000-00000000000b';

reset role;
select is(
  (select name::text from public.businesses where id = '00000000-0000-4000-8000-00000000000b'),
  'Kedai B',
  'A cannot update business B'
);
set local role authenticated;

-- ---------------------------------------------------------------------------
-- Owner B
-- ---------------------------------------------------------------------------
select set_config(
  'request.jwt.claims',
  '{"sub":"b0000000-0000-4000-8000-000000000002","role":"authenticated","email":"owner-b@example.com","aal":"aal1"}',
  true
);

select is((select count(*)::int from public.businesses), 1, 'B sees exactly one business');
select is((select slug::text from public.businesses), 'kedai-b', 'B sees only its own business');
select is(
  (select count(*)::int from public.orders where business_id = '00000000-0000-4000-8000-00000000000a'),
  0,
  'B cannot read A orders'
);
select is(
  (select count(*)::int from public.menu_categories where business_id = '00000000-0000-4000-8000-00000000000a'),
  0,
  'B cannot read A categories'
);

-- A foreign key also blocks building a cross-tenant row.
select throws_ok(
  $$ insert into public.menu_items (business_id, category_id, name, price_sen)
     values ('00000000-0000-4000-8000-00000000000b',
             '00000000-0000-4000-8000-0000000000c1', 'Cross', 100) $$,
  '23503',
  null,
  'B cannot attach A category to a B item'
);

-- ---------------------------------------------------------------------------
-- Anonymous customer
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;

select is((select count(*)::int from public.businesses), 0, 'Anon reads no businesses');
select is((select count(*)::int from public.orders), 0, 'Anon reads no orders');
select is((select count(*)::int from public.menu_items), 0, 'Anon reads no menu items');
select throws_ok(
  $$ insert into public.orders (business_id, source, total_sen)
     values ('00000000-0000-4000-8000-00000000000a', 'pos', 100) $$,
  '42501',
  null,
  'Anon cannot insert an order'
);
select throws_ok(
  $$ insert into public.memberships (business_id, user_id, role)
     values ('00000000-0000-4000-8000-00000000000a',
             'a0000000-0000-4000-8000-000000000001', 'owner') $$,
  '42501',
  null,
  'Anon cannot grant itself a membership'
);

reset role;

select * from finish();
rollback;
