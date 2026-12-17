-- Phase 4 · plans, invoices, the payment callback, and platform admin actions.
begin;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, email, aud, role) values
  ('c0000000-0000-4000-8000-000000000001', 'owner-p4@example.com',   'authenticated', 'authenticated'),
  ('c0000000-0000-4000-8000-000000000002', 'cashier-p4@example.com', 'authenticated', 'authenticated'),
  ('c0000000-0000-4000-8000-00000000000a', 'staff-p4@example.com',   'authenticated', 'authenticated');

insert into public.businesses (id, name, slug) values
  ('00000000-0000-4000-8000-0000000000b4', 'Kedai Empat', 'kedai-empat');

insert into public.memberships (business_id, user_id, role, status) values
  ('00000000-0000-4000-8000-0000000000b4', 'c0000000-0000-4000-8000-000000000001', 'owner', 'active'),
  ('00000000-0000-4000-8000-0000000000b4', 'c0000000-0000-4000-8000-000000000002', 'cashier', 'active');

insert into public.platform_admins (user_id) values
  ('c0000000-0000-4000-8000-00000000000a');

-- ---------------------------------------------------------------------------
-- Prices and plan helpers
-- ---------------------------------------------------------------------------

select is((select amount_sen from public.plan_prices where code = 'monthly'), 3900,
          'The monthly price is RM 39.00');
select is((select months from public.plan_prices where code = 'yearly'), 12,
          'The yearly price covers 12 months');

select set_config(
  'request.jwt.claims',
  '{"sub":"c0000000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal1"}',
  true
);
set local role authenticated;

select is(public.business_plan('00000000-0000-4000-8000-0000000000b4'), 'free',
          'A new business is on the free plan');
select is(public.plan_ai_limit('00000000-0000-4000-8000-0000000000b4'), 1,
          'The free plan allows 1 AI import each month');

-- ---------------------------------------------------------------------------
-- Invoices
-- ---------------------------------------------------------------------------

select lives_ok(
  $$select * from public.create_subscription_invoice(
      '00000000-0000-4000-8000-0000000000b4', 'monthly', 'sub_test0001')$$,
  'The owner can start a payment'
);
select is(
  (select status from public.subscription_invoices where provider_ref = 'sub_test0001'),
  'pending',
  'The invoice starts pending'
);
select is(
  (select amount_sen from public.subscription_invoices where provider_ref = 'sub_test0001'),
  3900,
  'The invoice holds the price in sen'
);
select is(
  (select count(*)::int from public.create_subscription_invoice(
     '00000000-0000-4000-8000-0000000000b4', 'monthly', 'sub_test0001')),
  1,
  'The same reference returns one invoice, not two'
);

select set_config(
  'request.jwt.claims',
  '{"sub":"c0000000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal1"}',
  true
);
select throws_ok(
  $$select * from public.create_subscription_invoice(
      '00000000-0000-4000-8000-0000000000b4', 'monthly', 'sub_test0002')$$,
  '42501',
  NULL,
  'A cashier cannot start a payment'
);

select set_config(
  'request.jwt.claims',
  '{"sub":"c0000000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal1"}',
  true
);
select throws_ok(
  $$select public.apply_subscription_payment('sub_test0001')$$,
  '42501',
  NULL,
  'A signed-in user cannot mark a payment paid'
);

-- ---------------------------------------------------------------------------
-- The Bayarcash callback (service role)
-- ---------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;

select is(
  public.apply_subscription_payment('sub_test0001', '{"status":"3"}'::jsonb),
  'paid',
  'The callback marks the invoice paid'
);
select ok(
  (select paid_until > now() from public.subscriptions
    where business_id = '00000000-0000-4000-8000-0000000000b4'),
  'The paid date moves into the future'
);
select is(
  public.business_plan('00000000-0000-4000-8000-0000000000b4'),
  'paid',
  'The business is on the paid plan'
);
select is(
  public.plan_ai_limit('00000000-0000-4000-8000-0000000000b4'),
  5,
  'The paid plan allows 5 AI imports each month'
);
select is(
  public.apply_subscription_payment('sub_test0001', '{}'::jsonb),
  'already',
  'A second callback for the same payment changes nothing'
);
select is(
  (select count(*)::int from public.audit_log where action = 'subscription.paid'),
  1,
  'The payment is written to the audit log once'
);

select lives_ok(
  $$select * from public.create_subscription_invoice(
      '00000000-0000-4000-8000-0000000000b4', 'monthly', 'sub_test0003')$$,
  'The service role can create an invoice'
);
select is(
  public.fail_subscription_invoice('sub_test0003', '{"status":"2"}'::jsonb),
  'failed',
  'A failed payment marks the invoice failed'
);

-- ---------------------------------------------------------------------------
-- Platform admin
-- ---------------------------------------------------------------------------

reset role;

select set_config(
  'request.jwt.claims',
  '{"sub":"c0000000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}',
  true
);
set local role authenticated;

select throws_ok(
  $$select * from public.admin_list_businesses()$$,
  '42501',
  NULL,
  'MFA alone is not enough to list businesses'
);

select set_config(
  'request.jwt.claims',
  '{"sub":"c0000000-0000-4000-8000-00000000000a","role":"authenticated","aal":"aal1"}',
  true
);
select throws_ok(
  $$select * from public.admin_list_businesses()$$,
  '42501',
  NULL,
  'A platform admin without MFA is refused'
);

select set_config(
  'request.jwt.claims',
  '{"sub":"c0000000-0000-4000-8000-00000000000a","role":"authenticated","aal":"aal2"}',
  true
);

select is(
  (select count(*)::int from public.admin_list_businesses()
    where business_id = '00000000-0000-4000-8000-0000000000b4'),
  1,
  'An admin with MFA sees the business list'
);
select is(
  (select owner_email from public.admin_list_businesses()
    where business_id = '00000000-0000-4000-8000-0000000000b4'),
  'owner-p4@example.com',
  'The list shows the owner email'
);
select is(
  (select plan from public.admin_list_businesses()
    where business_id = '00000000-0000-4000-8000-0000000000b4'),
  'paid',
  'The list shows the current plan'
);

select lives_ok(
  $$select public.admin_set_paid_until(
      '00000000-0000-4000-8000-0000000000b4', now() + interval '30 days')$$,
  'The admin can set the paid date'
);
select ok(
  (select paid_until > now() + interval '29 days' from public.subscriptions
    where business_id = '00000000-0000-4000-8000-0000000000b4'),
  'The new paid date is saved'
);

select lives_ok(
  $$select public.admin_set_business_status(
      '00000000-0000-4000-8000-0000000000b4', 'suspended')$$,
  'The admin can suspend a business'
);
select is(
  (select status from public.businesses where id = '00000000-0000-4000-8000-0000000000b4'),
  'suspended',
  'The business is suspended'
);
select is(
  (select count(*)::int from public.audit_log where action = 'business.suspended'),
  1,
  'The suspension is audited'
);

-- A suspended business cannot start a payment.
select set_config(
  'request.jwt.claims',
  '{"sub":"c0000000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal1"}',
  true
);
select throws_ok(
  $$select * from public.create_subscription_invoice(
      '00000000-0000-4000-8000-0000000000b4', 'monthly', 'sub_test0004')$$,
  '42501',
  NULL,
  'A suspended business cannot pay'
);

select set_config(
  'request.jwt.claims',
  '{"sub":"c0000000-0000-4000-8000-00000000000a","role":"authenticated","aal":"aal2"}',
  true
);
select lives_ok(
  $$select public.admin_set_business_status(
      '00000000-0000-4000-8000-0000000000b4', 'active')$$,
  'The admin can reactivate a business'
);

reset role;
select * from finish();
rollback;
