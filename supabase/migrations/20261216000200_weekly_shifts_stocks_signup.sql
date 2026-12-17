-- Follow-up changes: liquid glass theme, category colour, stock items linked
-- to menu items, weekly recurring shifts, and no auto business on signup.

-- ---------------------------------------------------------------------------
-- Theme: Warung becomes Liquid Glass
-- ---------------------------------------------------------------------------
alter table public.businesses drop constraint if exists businesses_ui_theme_check;
update public.businesses set ui_theme = 'liquid_glass' where ui_theme = 'warung';
alter table public.businesses alter column ui_theme set default 'dapurly';
alter table public.businesses
  add constraint businesses_ui_theme_check
  check (ui_theme in ('dapurly', 'minimal', 'liquid_glass'));

-- ---------------------------------------------------------------------------
-- Category colour (POS only, like item colour)
-- ---------------------------------------------------------------------------
alter table public.menu_categories
  add column if not exists color text
    check (color is null or color ~ '^#[0-9a-fA-F]{6}$');

-- ---------------------------------------------------------------------------
-- Stock items: ingredients or supplies with a custom unit and half steps
-- ---------------------------------------------------------------------------
create table if not exists public.stock_items (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  name        text not null check (length(btrim(name)) between 1 and 80),
  unit        text not null default 'unit' check (length(btrim(unit)) between 1 and 40),
  quantity    numeric(12, 2) not null default 0 check (quantity >= 0),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists stock_items_business_idx
  on public.stock_items (business_id, name);

alter table public.stock_items enable row level security;

create policy stock_items_select on public.stock_items
  for select to authenticated
  using (public.has_role(business_id, array['owner', 'cashier', 'kitchen']));

create policy stock_items_write on public.stock_items
  for all to authenticated
  using (public.has_role(business_id, array['owner']))
  with check (public.has_role(business_id, array['owner']));

create trigger stock_items_touch before update on public.stock_items
  for each row execute function public.set_updated_at();

alter table public.menu_items
  add column if not exists stock_item_id uuid references public.stock_items (id) on delete set null,
  add column if not exists stock_per_unit numeric(10, 2) not null default 1
    check (stock_per_unit > 0);

create index if not exists menu_items_stock_item_idx on public.menu_items (stock_item_id);

-- Each sale lowers the linked stock item too (and puts it back on delete).
create or replace function public.order_items_stock()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.menu_items;
  v_stock public.stock_items;
  v_amount numeric(12, 2);
begin
  if tg_op = 'INSERT' then
    if new.menu_item_id is null then
      return new;
    end if;

    select * into v_item from public.menu_items where id = new.menu_item_id for update;
    if v_item.id is null then
      return new;
    end if;

    if v_item.track_stock then
      update public.menu_items
      set stock_quantity = stock_quantity - new.quantity
      where id = v_item.id
        and track_stock
        and stock_quantity >= new.quantity;

      if not found then
        raise exception 'Not enough stock for %', v_item.name;
      end if;
    end if;

    if v_item.stock_item_id is not null then
      v_amount := new.quantity * v_item.stock_per_unit;
      select * into v_stock from public.stock_items where id = v_item.stock_item_id;
      update public.stock_items
      set quantity = quantity - v_amount
      where id = v_item.stock_item_id
        and quantity >= v_amount;

      if not found then
        raise exception 'Not enough stock for %', coalesce(v_stock.name, v_item.name);
      end if;
    end if;

    return new;
  end if;

  if old.menu_item_id is not null then
    select * into v_item from public.menu_items where id = old.menu_item_id;
    if v_item.id is not null then
      if v_item.track_stock then
        update public.menu_items
        set stock_quantity = stock_quantity + old.quantity
        where id = old.menu_item_id;
      end if;
      if v_item.stock_item_id is not null then
        update public.stock_items
        set quantity = quantity + old.quantity * v_item.stock_per_unit
        where id = v_item.stock_item_id;
      end if;
    end if;
  end if;
  return old;
end;
$$;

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

    update public.stock_items st
    set quantity = st.quantity + s.amount
    from (
      select m.stock_item_id, sum(oi.quantity * m.stock_per_unit) as amount
      from public.order_items oi
      join public.menu_items m on m.id = oi.menu_item_id
      where oi.order_id = new.id and m.stock_item_id is not null
      group by m.stock_item_id
    ) s
    where st.id = s.stock_item_id;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Weekly recurring shifts: weekday (0 = Monday) + minutes from midnight
-- ---------------------------------------------------------------------------
drop table if exists public.shifts;

create table public.shifts (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null references public.businesses (id) on delete cascade,
  user_id      uuid not null references auth.users (id) on delete cascade,
  weekday      smallint not null check (weekday between 0 and 6),
  start_minute integer not null check (start_minute >= 0 and start_minute < 1440),
  end_minute   integer not null check (end_minute > start_minute and end_minute <= 1440),
  created_by   uuid references auth.users (id) on delete set null,
  created_at   timestamptz not null default now()
);

create index if not exists shifts_business_idx on public.shifts (business_id, weekday);

alter table public.shifts enable row level security;

create policy shifts_select on public.shifts
  for select to authenticated
  using (public.has_role(business_id, array['owner', 'cashier', 'kitchen']));

create policy shifts_write_owner on public.shifts
  for all to authenticated
  using (public.has_role(business_id, array['owner']))
  with check (public.has_role(business_id, array['owner']));

-- ---------------------------------------------------------------------------
-- Signup no longer creates a business. After email confirmation the setup
-- page asks the person to create or join a business.
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Staff names and emails for the staff list (safe columns only).
-- ---------------------------------------------------------------------------
create or replace function public.business_staff(p_business_id uuid)
returns table (
  user_id uuid,
  email text,
  name text,
  role text,
  invited_email text
)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
begin
  if not public.has_role(p_business_id, array['owner', 'cashier', 'kitchen']) then
    raise exception 'Not a member of this business' using errcode = '42501';
  end if;

  return query
  select
    m.user_id,
    coalesce(u.email::text, m.invited_email::text) as email,
    coalesce(
      nullif(u.raw_user_meta_data ->> 'display_name', ''),
      nullif(u.raw_user_meta_data ->> 'full_name', ''),
      nullif(u.raw_user_meta_data ->> 'name', '')
    ) as name,
    m.role,
    m.invited_email::text
  from public.memberships m
  left join auth.users u on u.id = m.user_id
  where m.business_id = p_business_id
    and m.status = 'active'
  order by (m.role = 'owner') desc, email;
end;
$$;

revoke all on function public.business_staff(uuid) from public, anon;
grant execute on function public.business_staff(uuid) to authenticated;
