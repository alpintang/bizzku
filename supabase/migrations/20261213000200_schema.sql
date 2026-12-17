-- Phase 1 · tables, constraints and indexes.
-- Money is integer sen. Times are timestamptz. Business days use Asia/Kuala_Lumpur.

-- ---------------------------------------------------------------------------
-- Tenants and people
-- ---------------------------------------------------------------------------

create table public.businesses (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(btrim(name)) between 1 and 80),
  slug       extensions.citext not null unique
             check (slug::text ~ '^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])?$'),
  logo_url   text,
  status     text not null default 'active' check (status in ('active', 'suspended')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.businesses is 'One row per merchant. Owns all tenant data.';

create table public.memberships (
  id            uuid primary key default gen_random_uuid(),
  business_id   uuid not null references public.businesses (id) on delete cascade,
  user_id       uuid references auth.users (id) on delete cascade,
  invited_email extensions.citext,
  role          text not null check (role in ('owner', 'cashier', 'kitchen')),
  status        text not null default 'active' check (status in ('invited', 'active', 'removed')),
  created_at    timestamptz not null default now(),
  constraint membership_has_target check (user_id is not null or invited_email is not null),
  constraint membership_invite_has_email check (status <> 'invited' or invited_email is not null)
);

create unique index memberships_business_user_key
  on public.memberships (business_id, user_id) where user_id is not null;
create unique index memberships_business_email_key
  on public.memberships (business_id, lower(invited_email)) where invited_email is not null;
create index memberships_user_idx on public.memberships (user_id) where user_id is not null;

comment on table public.memberships is
  'A person''s role in one business. Invites are rows with status=invited and an email.';

create table public.platform_admins (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

comment on table public.platform_admins is
  'Dapurly staff. No client can write here. MFA (aal2) is required by the RLS helper.';

-- ---------------------------------------------------------------------------
-- Menu
-- ---------------------------------------------------------------------------

create table public.menu_categories (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  name        text not null check (length(btrim(name)) between 1 and 60),
  sort_order  integer not null default 0,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  unique (id, business_id)
);

create table public.menu_items (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  category_id uuid,
  name        text not null check (length(btrim(name)) between 1 and 120),
  description text,
  price_sen   integer not null check (price_sen between 0 and 100000000),
  image_url   text,
  is_active   boolean not null default true,
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now(),
  unique (id, business_id),
  -- A category from another business can never be attached.
  constraint menu_items_category_same_business
    foreign key (category_id, business_id)
    references public.menu_categories (id, business_id) on delete set null (category_id)
);

create table public.item_options (
  id              uuid primary key default gen_random_uuid(),
  business_id     uuid not null references public.businesses (id) on delete cascade,
  menu_item_id    uuid not null,
  name            text not null check (length(btrim(name)) between 1 and 60),
  price_delta_sen integer not null default 0 check (price_delta_sen between -1000000 and 1000000),
  sort_order      integer not null default 0,
  is_active       boolean not null default true,
  constraint item_options_item_same_business
    foreign key (menu_item_id, business_id)
    references public.menu_items (id, business_id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- Tables (dining tables) and counters
-- ---------------------------------------------------------------------------

create table public.tables (
  id               uuid primary key default gen_random_uuid(),
  business_id      uuid not null references public.businesses (id) on delete cascade,
  label            text not null check (length(btrim(label)) between 1 and 30),
  token            text not null unique default encode(extensions.gen_random_bytes(16), 'hex'),
  is_active        boolean not null default true,
  token_rotated_at timestamptz,
  created_at       timestamptz not null default now(),
  unique (id, business_id)
);

comment on column public.tables.token is
  'Unguessable 32-char hex secret in the QR URL. The owner can rotate it to invalidate printed codes.';

create table public.order_number_counters (
  business_id   uuid not null references public.businesses (id) on delete cascade,
  business_date date not null,
  last_number   integer not null default 0,
  primary key (business_id, business_date)
);

comment on table public.order_number_counters is
  'Atomic daily order number source. Updated only inside next_order_number().';

-- ---------------------------------------------------------------------------
-- Orders
-- ---------------------------------------------------------------------------

create table public.orders (
  id                uuid primary key default gen_random_uuid(),
  business_id       uuid not null references public.businesses (id) on delete cascade,
  -- Filled by the orders_assign_number trigger; NOT NULL is checked after it runs.
  order_number      integer not null check (order_number > 0),
  business_date     date not null default ((now() at time zone 'Asia/Kuala_Lumpur')::date),
  source            text not null check (source in ('pos', 'table', 'pickup', 'preorder')),
  status            text not null default 'new'
                    check (status in ('awaiting_payment', 'new', 'preparing', 'ready', 'completed', 'cancelled')),
  payment_status    text not null default 'unpaid'
                    check (payment_status in ('unpaid', 'paid', 'refunded')),
  total_sen         integer not null default 0 check (total_sen >= 0),
  public_token      text not null unique default encode(extensions.gen_random_bytes(16), 'hex'),
  client_request_id text,
  table_id          uuid,
  note              text,
  created_by        uuid references auth.users (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (id, business_id),
  unique (business_id, business_date, order_number),
  constraint orders_table_same_business
    foreign key (table_id, business_id)
    references public.tables (id, business_id) on delete set null (table_id)
);

create unique index orders_client_request_key
  on public.orders (business_id, client_request_id) where client_request_id is not null;
create index orders_kitchen_queue_idx
  on public.orders (business_id, status, created_at) where status <> 'completed';
create index orders_business_date_idx on public.orders (business_id, business_date);

comment on column public.orders.status is
  'awaiting_payment: customer order held off the kitchen until money is confirmed.';
comment on column public.orders.client_request_id is
  'Set by the cashier screen when offline. A repeated sync cannot create a second order.';

create table public.order_items (
  id           uuid primary key default gen_random_uuid(),
  order_id     uuid not null,
  business_id  uuid not null,
  menu_item_id uuid,
  name         text not null,
  price_sen    integer not null check (price_sen >= 0),
  quantity     integer not null check (quantity between 1 and 99),
  options      jsonb not null default '[]'::jsonb
               check (jsonb_typeof(options) = 'array'),
  note         text,
  constraint order_items_order_same_business
    foreign key (order_id, business_id)
    references public.orders (id, business_id) on delete cascade,
  constraint order_items_menu_item_same_business
    foreign key (menu_item_id, business_id)
    references public.menu_items (id, business_id) on delete set null (menu_item_id)
);

create index order_items_order_idx on public.order_items (order_id);

-- ---------------------------------------------------------------------------
-- Money
-- ---------------------------------------------------------------------------

create table public.payments (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null references public.businesses (id) on delete cascade,
  order_id     uuid not null,
  provider     text not null check (provider in ('bayarcash', 'cash', 'manual')),
  provider_ref text not null check (length(provider_ref) between 1 and 200),
  amount_sen   integer not null check (amount_sen >= 0),
  status       text not null check (status in ('pending', 'paid', 'failed', 'refunded')),
  raw_callback jsonb,
  created_at   timestamptz not null default now(),
  constraint payments_order_same_business
    foreign key (order_id, business_id)
    references public.orders (id, business_id) on delete cascade,
  -- Makes a replayed provider callback a no-op, not a second payment.
  unique (provider, provider_ref)
);

create index payments_order_idx on public.payments (order_id);

create table public.subscriptions (
  business_id uuid primary key references public.businesses (id) on delete cascade,
  paid_until  timestamptz,
  updated_at  timestamptz not null default now()
);

create table public.subscription_invoices (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null references public.businesses (id) on delete cascade,
  amount_sen   integer not null check (amount_sen > 0),
  provider     text not null default 'bayarcash' check (provider in ('bayarcash')),
  provider_ref text not null unique,
  status       text not null check (status in ('pending', 'paid', 'failed', 'refunded')),
  period_start timestamptz not null,
  period_end   timestamptz not null,
  raw_callback jsonb,
  created_at   timestamptz not null default now()
);

create table public.gateway_accounts (
  id              uuid primary key default gen_random_uuid(),
  business_id     uuid not null references public.businesses (id) on delete cascade,
  provider        text not null check (provider in ('bayarcash')),
  -- Points at vault.secrets. The UI writes it and can never read it back.
  vault_secret_id uuid not null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (business_id, provider)
);

create table public.ai_import_usage (
  business_id uuid not null references public.businesses (id) on delete cascade,
  month       date not null check (date_trunc('month', month)::date = month),
  count       integer not null default 0 check (count between 0 and 5),
  updated_at  timestamptz not null default now(),
  primary key (business_id, month)
);

-- ---------------------------------------------------------------------------
-- Audit
-- ---------------------------------------------------------------------------

create table public.audit_log (
  id            bigint generated always as identity primary key,
  business_id   uuid references public.businesses (id) on delete set null,
  actor_user_id uuid,
  actor_role    text,
  action        text not null,
  target_type   text not null,
  target_id     text,
  details       jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now()
);

create index audit_log_business_idx on public.audit_log (business_id, created_at desc);
