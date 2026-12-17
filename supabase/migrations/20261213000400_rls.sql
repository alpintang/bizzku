-- Phase 1 · Row Level Security. Default is deny: a table with RLS on and no
-- matching policy returns nothing and accepts nothing.

alter table public.businesses            enable row level security;
alter table public.memberships           enable row level security;
alter table public.platform_admins       enable row level security;
alter table public.menu_categories       enable row level security;
alter table public.menu_items            enable row level security;
alter table public.item_options          enable row level security;
alter table public.tables                enable row level security;
alter table public.order_number_counters enable row level security;
alter table public.orders                enable row level security;
alter table public.order_items           enable row level security;
alter table public.payments              enable row level security;
alter table public.subscriptions         enable row level security;
alter table public.subscription_invoices enable row level security;
alter table public.gateway_accounts      enable row level security;
alter table public.ai_import_usage       enable row level security;
alter table public.audit_log             enable row level security;

-- --------------------------------------------------------------------------
-- businesses
-- --------------------------------------------------------------------------
create policy businesses_select on public.businesses
  for select to authenticated
  using (
    public.has_role(id, array['owner', 'cashier', 'kitchen'])
    or public.is_platform_admin()
  );

create policy businesses_update_owner on public.businesses
  for update to authenticated
  using (public.has_role(id, array['owner']))
  with check (public.has_role(id, array['owner']));

-- Only platform admins may suspend or unsuspend (enforced again by trigger).
create policy businesses_update_admin on public.businesses
  for update to authenticated
  using (public.is_platform_admin())
  with check (public.is_platform_admin());

-- --------------------------------------------------------------------------
-- memberships
-- --------------------------------------------------------------------------
create policy memberships_select on public.memberships
  for select to authenticated
  using (
    user_id = auth.uid()
    or public.has_role(business_id, array['owner'])
    or public.is_platform_admin()
  );

create policy memberships_insert_owner on public.memberships
  for insert to authenticated
  with check (public.has_role(business_id, array['owner']));

create policy memberships_update_owner on public.memberships
  for update to authenticated
  using (public.has_role(business_id, array['owner']))
  with check (public.has_role(business_id, array['owner']));

create policy memberships_delete_owner on public.memberships
  for delete to authenticated
  using (public.has_role(business_id, array['owner']));

-- --------------------------------------------------------------------------
-- platform_admins: read your own row so the app can route you to /admin.
-- No insert, update or delete policy exists for any client.
-- --------------------------------------------------------------------------
create policy platform_admins_select_self on public.platform_admins
  for select to authenticated
  using (user_id = auth.uid());

-- --------------------------------------------------------------------------
-- menu (staff read, owner writes)
-- --------------------------------------------------------------------------
create policy menu_categories_select on public.menu_categories
  for select to authenticated
  using (public.has_role(business_id, array['owner', 'cashier', 'kitchen']));

create policy menu_categories_write on public.menu_categories
  for all to authenticated
  using (public.has_role(business_id, array['owner']))
  with check (public.has_role(business_id, array['owner']));

create policy menu_items_select on public.menu_items
  for select to authenticated
  using (public.has_role(business_id, array['owner', 'cashier', 'kitchen']));

create policy menu_items_write on public.menu_items
  for all to authenticated
  using (public.has_role(business_id, array['owner']))
  with check (public.has_role(business_id, array['owner']));

create policy item_options_select on public.item_options
  for select to authenticated
  using (public.has_role(business_id, array['owner', 'cashier', 'kitchen']));

create policy item_options_write on public.item_options
  for all to authenticated
  using (public.has_role(business_id, array['owner']))
  with check (public.has_role(business_id, array['owner']));

-- --------------------------------------------------------------------------
-- tables: paid plan only. Cashiers read them; owners manage them.
-- --------------------------------------------------------------------------
create policy tables_select on public.tables
  for select to authenticated
  using (public.has_role(business_id, array['owner', 'cashier']));

create policy tables_write_owner_paid on public.tables
  for all to authenticated
  using (
    public.has_role(business_id, array['owner'])
    and public.business_plan(business_id) = 'paid'
  )
  with check (
    public.has_role(business_id, array['owner'])
    and public.business_plan(business_id) = 'paid'
  );

-- --------------------------------------------------------------------------
-- orders
-- --------------------------------------------------------------------------
-- Kitchen sees live orders only: never a held (unpaid) customer order.
create policy orders_select on public.orders
  for select to authenticated
  using (
    public.has_role(business_id, array['owner', 'cashier'])
    or (
      public.has_role(business_id, array['kitchen'])
      and status <> 'awaiting_payment'
      -- A counter order may be paid later; a customer order may not.
      and (payment_status = 'paid' or source = 'pos')
    )
  );

-- Staff create orders. Customer orders arrive through the create-order Edge
-- Function, which uses the secret key and its own validation.
create policy orders_insert_staff on public.orders
  for insert to authenticated
  with check (
    public.has_role(business_id, array['owner', 'cashier'])
    and source = 'pos'
    and created_by = auth.uid()
  );

create policy orders_update_staff on public.orders
  for update to authenticated
  using (public.has_role(business_id, array['owner', 'cashier']))
  with check (public.has_role(business_id, array['owner', 'cashier']));

create policy orders_update_kitchen on public.orders
  for update to authenticated
  using (
    public.has_role(business_id, array['kitchen'])
    and status <> 'awaiting_payment'
    and (payment_status = 'paid' or source = 'pos')
  )
  with check (public.has_role(business_id, array['kitchen']));

-- No delete policy: orders are cancelled, never removed.

create policy order_items_select on public.order_items
  for select to authenticated
  using (public.has_role(business_id, array['owner', 'cashier', 'kitchen']));

create policy order_items_write on public.order_items
  for all to authenticated
  using (public.has_role(business_id, array['owner', 'cashier']))
  with check (public.has_role(business_id, array['owner', 'cashier']));

-- --------------------------------------------------------------------------
-- money
-- --------------------------------------------------------------------------
create policy payments_select on public.payments
  for select to authenticated
  using (public.has_role(business_id, array['owner', 'cashier']));

-- Only counter payments are written by the browser. Gateway payments are
-- written by Edge Functions with the secret key after a verified callback.
create policy payments_insert_counter on public.payments
  for insert to authenticated
  with check (
    public.has_role(business_id, array['owner', 'cashier'])
    and provider in ('cash', 'manual')
  );

create policy subscriptions_select_owner on public.subscriptions
  for select to authenticated
  using (public.has_role(business_id, array['owner']) or public.is_platform_admin());

create policy subscription_invoices_select_owner on public.subscription_invoices
  for select to authenticated
  using (public.has_role(business_id, array['owner']) or public.is_platform_admin());

-- --------------------------------------------------------------------------
-- gateway_accounts: owner only, paid plan, write-only from the browser.
-- The row holds a Vault secret id, never the key itself.
-- --------------------------------------------------------------------------
create policy gateway_accounts_select_owner on public.gateway_accounts
  for select to authenticated
  using (public.has_role(business_id, array['owner']));

create policy gateway_accounts_insert_owner_paid on public.gateway_accounts
  for insert to authenticated
  with check (
    public.has_role(business_id, array['owner'])
    and public.business_plan(business_id) = 'paid'
  );

create policy gateway_accounts_update_owner_paid on public.gateway_accounts
  for update to authenticated
  using (
    public.has_role(business_id, array['owner'])
    and public.business_plan(business_id) = 'paid'
  )
  with check (
    public.has_role(business_id, array['owner'])
    and public.business_plan(business_id) = 'paid'
  );

-- No delete: a gateway change is a replace, and it is audited.

create policy ai_import_usage_select_owner on public.ai_import_usage
  for select to authenticated
  using (public.has_role(business_id, array['owner']));

-- --------------------------------------------------------------------------
-- audit_log: read only, and only through policies. Writes happen inside
-- SECURITY DEFINER functions, so no insert policy exists.
-- --------------------------------------------------------------------------
create policy audit_log_select on public.audit_log
  for select to authenticated
  using (public.has_role(business_id, array['owner']) or public.is_platform_admin());
