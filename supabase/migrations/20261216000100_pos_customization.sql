-- POS polish: app themes, category layout, menu tabs, item colour, stock,
-- universal add-ons, team invites by code/email, shifts and admin sales rows.

-- ---------------------------------------------------------------------------
-- Business UI settings (theme + category layout)
-- ---------------------------------------------------------------------------
alter table public.businesses
  add column if not exists ui_theme text not null default 'dapurly'
    check (ui_theme in ('dapurly', 'minimal', 'warung')),
  add column if not exists category_layout text not null default 'list'
    check (category_layout in ('list', 'boxes'));

-- ---------------------------------------------------------------------------
-- Menu tabs, category tab link, item colour and stock
-- ---------------------------------------------------------------------------
create table if not exists public.menu_tabs (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  name        text not null check (length(btrim(name)) between 1 and 60),
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now()
);

create index if not exists menu_tabs_business_idx on public.menu_tabs (business_id, sort_order);

alter table public.menu_tabs enable row level security;

create policy menu_tabs_select on public.menu_tabs
  for select to authenticated
  using (public.has_role(business_id, array['owner', 'cashier', 'kitchen']));

create policy menu_tabs_write on public.menu_tabs
  for all to authenticated
  using (public.has_role(business_id, array['owner']))
  with check (public.has_role(business_id, array['owner']));

alter table public.menu_categories
  add column if not exists tab_id uuid references public.menu_tabs (id) on delete set null;

create index if not exists menu_categories_tab_idx on public.menu_categories (tab_id);

alter table public.menu_items
  add column if not exists color text
    check (color is null or color ~ '^#[0-9a-fA-F]{6}$'),
  add column if not exists track_stock boolean not null default false,
  add column if not exists stock_quantity integer not null default 0
    check (stock_quantity >= 0);

comment on column public.menu_items.color is
  'Optional tile colour. Shown on the POS tile only, never on public ordering pages.';

-- ---------------------------------------------------------------------------
-- Universal add-ons: an item_options row with menu_item_id null applies to a
-- whole category (category_id set) or to every item (both null).
-- ---------------------------------------------------------------------------
alter table public.item_options alter column menu_item_id drop not null;
alter table public.item_options
  add column if not exists category_id uuid references public.menu_categories (id) on delete cascade;

create index if not exists item_options_category_idx on public.item_options (category_id);

-- ---------------------------------------------------------------------------
-- Stock deduction and restore
-- ---------------------------------------------------------------------------
create or replace function public.order_items_stock()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.menu_items;
begin
  if tg_op = 'INSERT' then
    if new.menu_item_id is null then
      return new;
    end if;

    select * into v_item from public.menu_items where id = new.menu_item_id for update;
    if v_item.id is null or not v_item.track_stock then
      return new;
    end if;

    update public.menu_items
    set stock_quantity = stock_quantity - new.quantity
    where id = new.menu_item_id
      and track_stock
      and stock_quantity >= new.quantity;

    if not found then
      raise exception 'Not enough stock for %', v_item.name;
    end if;
    return new;
  end if;

  -- Delete restores stock (order lines are not deleted in normal use, but keep
  -- the pair symmetrical).
  if old.menu_item_id is not null then
    update public.menu_items
    set stock_quantity = stock_quantity + old.quantity
    where id = old.menu_item_id and track_stock;
  end if;
  return old;
end;
$$;

drop trigger if exists order_items_stock on public.order_items;
create trigger order_items_stock
  after insert or delete on public.order_items
  for each row execute function public.order_items_stock();

-- A cancelled order puts its tracked stock back once.
create or replace function public.restore_stock_on_cancel()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'cancelled' and old.status <> 'cancelled' then
    update public.menu_items m
    set stock_quantity = m.stock_quantity + s.quantity
    from (
      select menu_item_id, sum(quantity)::int as quantity
      from public.order_items
      where order_id = new.id and menu_item_id is not null
      group by menu_item_id
    ) s
    where m.id = s.menu_item_id and m.track_stock;
  end if;
  return new;
end;
$$;

drop trigger if exists orders_restore_stock on public.orders;
create trigger orders_restore_stock
  after update of status on public.orders
  for each row execute function public.restore_stock_on_cancel();

-- ---------------------------------------------------------------------------
-- Team invites: codes with instant or approval mode, plus pending membership
-- ---------------------------------------------------------------------------
alter table public.memberships drop constraint if exists memberships_status_check;
alter table public.memberships
  add constraint memberships_status_check
  check (status in ('invited', 'active', 'removed', 'pending'));

create table if not exists public.business_invite_codes (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null references public.businesses (id) on delete cascade,
  code         text not null unique check (code ~ '^[A-Z0-9]{6,10}$'),
  role         text not null default 'cashier' check (role in ('cashier', 'kitchen')),
  auto_approve boolean not null default true,
  is_active    boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists business_invite_codes_business_idx
  on public.business_invite_codes (business_id);

alter table public.business_invite_codes enable row level security;

create policy business_invite_codes_owner on public.business_invite_codes
  for all to authenticated
  using (public.has_role(business_id, array['owner']))
  with check (public.has_role(business_id, array['owner']));

create trigger business_invite_codes_touch before update on public.business_invite_codes
  for each row execute function public.set_updated_at();

create or replace function public.join_business_by_code(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_code public.business_invite_codes;
  v_business public.businesses;
  v_existing public.memberships;
  v_status text;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'Sign in first';
  end if;

  select * into v_code
  from public.business_invite_codes c
  where c.code = upper(btrim(coalesce(p_code, ''))) and c.is_active;

  if v_code.id is null then
    raise exception 'This invite code is not valid';
  end if;

  select * into v_business
  from public.businesses b
  where b.id = v_code.business_id and b.status = 'active';

  if v_business.id is null then
    raise exception 'This shop is not active';
  end if;

  v_status := case when v_code.auto_approve then 'active' else 'pending' end;

  select * into v_existing
  from public.memberships m
  where m.business_id = v_business.id
    and (m.user_id = v_uid or lower(m.invited_email::text) = v_email)
  order by m.created_at
  limit 1;

  if v_existing.id is not null then
    if v_existing.status = 'active' then
      return jsonb_build_object(
        'business_id', v_business.id,
        'business_name', v_business.name,
        'status', 'active',
        'already_member', true
      );
    end if;

    update public.memberships
    set user_id = v_uid,
        invited_email = coalesce(invited_email, v_email),
        role = v_code.role,
        status = v_status
    where id = v_existing.id
    returning id into v_id;
  else
    insert into public.memberships (business_id, user_id, invited_email, role, status)
    values (v_business.id, v_uid, nullif(v_email, ''), v_code.role, v_status)
    returning id into v_id;
  end if;

  return jsonb_build_object(
    'business_id', v_business.id,
    'business_name', v_business.name,
    'status', v_status,
    'already_member', false
  );
end;
$$;

revoke all on function public.join_business_by_code(text) from public, anon;
grant execute on function public.join_business_by_code(text) to authenticated;

-- ---------------------------------------------------------------------------
-- Shifts
-- ---------------------------------------------------------------------------
create table if not exists public.shifts (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  starts_at   timestamptz not null,
  ends_at     timestamptz not null,
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  check (ends_at > starts_at)
);

create index if not exists shifts_business_idx on public.shifts (business_id, starts_at);

alter table public.shifts enable row level security;

create policy shifts_select on public.shifts
  for select to authenticated
  using (public.has_role(business_id, array['owner', 'cashier', 'kitchen']));

create policy shifts_write_owner on public.shifts
  for all to authenticated
  using (public.has_role(business_id, array['owner']))
  with check (public.has_role(business_id, array['owner']));

-- ---------------------------------------------------------------------------
-- Public menus: include universal add-ons. Item colour and stock stay private.
-- ---------------------------------------------------------------------------
create or replace function public.get_table_menu(p_token text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'business_name', b.name,
    'business_slug', b.slug::text,
    'logo_url', b.logo_url,
    'table_label', t.label,
    'online_payment', public.business_plan(b.id) = 'paid'
      and public.is_business_active(b.id)
      and exists (
        select 1 from public.gateway_accounts g
        where g.business_id = b.id and g.provider = 'bayarcash'
      ),
    'categories', coalesce((
      select jsonb_agg(
               jsonb_build_object('id', c.id, 'name', c.name, 'sort_order', c.sort_order)
               order by c.sort_order, c.name
             )
      from public.menu_categories c
      where c.business_id = b.id and c.is_active
    ), '[]'::jsonb),
    'items', coalesce((
      select jsonb_agg(
               jsonb_build_object(
                 'id', m.id,
                 'category_id', m.category_id,
                 'name', m.name,
                 'description', m.description,
                 'price_sen', m.price_sen,
                 'image_url', m.image_url,
                 'sort_order', m.sort_order
               )
               order by m.sort_order, m.name
             )
      from public.menu_items m
      where m.business_id = b.id and m.is_active
    ), '[]'::jsonb),
    'options', coalesce((
      select jsonb_agg(
               jsonb_build_object(
                 'id', o.id,
                 'menu_item_id', o.menu_item_id,
                 'category_id', o.category_id,
                 'name', o.name,
                 'price_delta_sen', o.price_delta_sen,
                 'sort_order', o.sort_order
               )
               order by o.sort_order, o.name
             )
      from public.item_options o
      where o.business_id = b.id and o.is_active
    ), '[]'::jsonb)
  )
  from public.tables t
  join public.businesses b on b.id = t.business_id
  where p_token is not null
    and length(p_token) between 16 and 64
    and t.token = p_token
    and t.is_active
    and b.status = 'active'
    and public.business_plan(b.id) = 'paid';
$$;

revoke all on function public.get_table_menu(text) from public, anon, authenticated;
grant execute on function public.get_table_menu(text) to anon, authenticated;

create or replace function public.get_public_menu(p_slug text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'business_name', b.name,
    'business_slug', b.slug::text,
    'logo_url', b.logo_url,
    'online_payment', public.business_plan(b.id) = 'paid'
      and public.is_business_active(b.id)
      and exists (
        select 1 from public.gateway_accounts g
        where g.business_id = b.id and g.provider = 'bayarcash'
      ),
    'preorder_enabled', coalesce((
      select s.is_enabled
      from public.preorder_settings s
      where s.business_id = b.id
    ), false),
    'categories', coalesce((
      select jsonb_agg(
               jsonb_build_object('id', c.id, 'name', c.name, 'sort_order', c.sort_order)
               order by c.sort_order, c.name
             )
      from public.menu_categories c
      where c.business_id = b.id and c.is_active
    ), '[]'::jsonb),
    'items', coalesce((
      select jsonb_agg(
               jsonb_build_object(
                 'id', m.id,
                 'category_id', m.category_id,
                 'name', m.name,
                 'description', m.description,
                 'price_sen', m.price_sen,
                 'image_url', m.image_url,
                 'sort_order', m.sort_order
               )
               order by m.sort_order, m.name
             )
      from public.menu_items m
      where m.business_id = b.id and m.is_active
    ), '[]'::jsonb),
    'options', coalesce((
      select jsonb_agg(
               jsonb_build_object(
                 'id', o.id,
                 'menu_item_id', o.menu_item_id,
                 'category_id', o.category_id,
                 'name', o.name,
                 'price_delta_sen', o.price_delta_sen,
                 'sort_order', o.sort_order
               )
               order by o.sort_order, o.name
             )
      from public.item_options o
      where o.business_id = b.id and o.is_active
    ), '[]'::jsonb)
  )
  from public.businesses b
  where p_slug is not null
    and length(p_slug) between 2 and 40
    and b.slug = p_slug
    and b.status = 'active'
    and public.business_plan(b.id) = 'paid';
$$;

revoke all on function public.get_public_menu(text) from public, anon, authenticated;
grant execute on function public.get_public_menu(text) to anon, authenticated;

-- Order lines accept an item option that belongs to the item, or a universal
-- add-on that targets the item's category or all items.
create or replace function public._insert_order_lines(
  p_order_id    uuid,
  p_business_id uuid,
  p_lines       jsonb
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_line jsonb;
  v_item public.menu_items;
  v_option_ids uuid[];
  v_option record;
  v_option_count integer;
  v_price integer;
  v_quantity integer;
  v_options jsonb;
  v_seen integer := 0;
  v_total integer := 0;
begin
  if p_lines is null or jsonb_typeof(p_lines) <> 'array'
     or jsonb_array_length(p_lines) = 0
     or jsonb_array_length(p_lines) > 50 then
    raise exception 'An order needs 1 to 50 lines';
  end if;

  for v_line in select jsonb_array_elements(p_lines) loop
    begin
      select m.* into v_item
      from public.menu_items m
      where m.id = (v_line ->> 'menu_item_id')::uuid
        and m.business_id = p_business_id
        and m.is_active;
    exception when others then
      raise exception 'Bad menu item in line %', v_seen + 1;
    end;
    if v_item.id is null then
      raise exception 'A menu item in line % is not on sale', v_seen + 1;
    end if;

    begin
      v_quantity := (v_line ->> 'quantity')::int;
    exception when others then
      raise exception 'Bad quantity in line %', v_seen + 1;
    end;
    if v_quantity is null or v_quantity < 1 or v_quantity > 99 then
      raise exception 'Bad quantity in line %', v_seen + 1;
    end if;

    v_price := v_item.price_sen;
    v_options := '[]'::jsonb;

    if v_line ? 'option_ids' and jsonb_typeof(v_line -> 'option_ids') = 'array' then
      begin
        select array_agg(value::uuid) into v_option_ids
        from jsonb_array_elements_text(v_line -> 'option_ids');
      exception when others then
        raise exception 'Bad option in line %', v_seen + 1;
      end;

      v_option_count := coalesce(array_length(v_option_ids, 1), 0);
      if v_option_count > 0 then
        if v_option_count > 5 then
          raise exception 'Too many options in line %', v_seen + 1;
        end if;

        for v_option in
          select o.id, o.name, o.price_delta_sen, o.sort_order
          from public.item_options o
          where o.id = any (v_option_ids)
            and o.business_id = p_business_id
            and o.is_active
            and (
              o.menu_item_id = v_item.id
              or (
                o.menu_item_id is null
                and (o.category_id is null or o.category_id = v_item.category_id)
              )
            )
          order by o.sort_order, o.name
        loop
          v_price := v_price + v_option.price_delta_sen;
          v_options := v_options || jsonb_build_array(
            jsonb_build_object('name', v_option.name, 'price_delta_sen', v_option.price_delta_sen)
          );
        end loop;

        if jsonb_array_length(v_options) <> v_option_count then
          raise exception 'An option in line % does not belong to that item', v_seen + 1;
        end if;
      end if;
    end if;

    if v_price < 0 then
      raise exception 'Line % cannot be negative', v_seen + 1;
    end if;

    insert into public.order_items (
      order_id, business_id, menu_item_id, name, price_sen, quantity, options, note
    ) values (
      p_order_id,
      p_business_id,
      v_item.id,
      case when jsonb_array_length(v_options) > 0
        then v_item.name || ' + ' || (
          select string_agg(opt ->> 'name', ', ')
          from jsonb_array_elements(v_options) opt
        )
        else v_item.name
      end,
      v_price,
      v_quantity,
      v_options,
      nullif(left(btrim(coalesce(v_line ->> 'note', '')), 120), '')
    );

    v_total := v_total + v_price * v_quantity;
    v_seen := v_seen + 1;
  end loop;

  return v_total;
end;
$$;

revoke all on function public._insert_order_lines(uuid, uuid, jsonb)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Admin sales rows: include the business so the console can draw one line per
-- shop and export a CSV.
-- ---------------------------------------------------------------------------
drop function if exists public.admin_sales_rows(text);

create function public.admin_sales_rows(p_range text default 'day')
returns table (
  business_id uuid,
  business_name text,
  business_date date,
  total_sen integer
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_start date;
begin
  if not public.is_platform_admin() then
    raise exception 'Platform admins only' using errcode = '42501';
  end if;

  v_start := case p_range
    when 'month' then (date_trunc('month', public.kl_today()) - interval '11 months')::date
    when 'year' then make_date(extract(year from public.kl_today())::int - 4, 1, 1)
    else public.kl_today() - 13
  end;

  return query
  select b.id, b.name, o.business_date, o.total_sen
  from public.orders o
  join public.businesses b on b.id = o.business_id
  where o.business_date >= v_start
    and o.business_date <= public.kl_today()
    and o.payment_status = 'paid'
    and o.status <> 'cancelled';
end;
$$;

revoke all on function public.admin_sales_rows(text) from public, anon;
grant execute on function public.admin_sales_rows(text) to authenticated;
