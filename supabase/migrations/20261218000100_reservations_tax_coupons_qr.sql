-- Table reservations, static QR image, SST tax (6% / 8% alcohol),
-- coupons, and order totals that include discount and tax.

-- ---------------------------------------------------------------------------
-- Business settings: SST tax and static payment QR image
-- ---------------------------------------------------------------------------
alter table public.businesses
  add column if not exists tax_enabled boolean not null default false,
  add column if not exists static_qr_url text;

-- ---------------------------------------------------------------------------
-- Menu items: alcoholic flag (SST 8% instead of 6%)
-- ---------------------------------------------------------------------------
alter table public.menu_items
  add column if not exists is_alcoholic boolean not null default false;

-- ---------------------------------------------------------------------------
-- Orders: coupon, discount and tax totals
-- ---------------------------------------------------------------------------
alter table public.order_items
  add column if not exists is_alcoholic boolean not null default false;

alter table public.orders
  add column if not exists coupon_code text,
  add column if not exists discount_sen integer not null default 0
    check (discount_sen >= 0),
  add column if not exists tax_sen integer not null default 0
    check (tax_sen >= 0);

-- ---------------------------------------------------------------------------
-- Coupons
-- ---------------------------------------------------------------------------
create table if not exists public.coupons (
  id             uuid primary key default gen_random_uuid(),
  business_id    uuid not null references public.businesses (id) on delete cascade,
  code           text not null check (code ~ '^[A-Z0-9_-]{2,30}$'),
  kind           text not null check (kind in ('percent', 'fixed')),
  value          integer not null check (value > 0),
  min_spend_sen  integer not null default 0 check (min_spend_sen >= 0),
  max_uses       integer check (max_uses is null or max_uses > 0),
  used_count     integer not null default 0 check (used_count >= 0),
  is_active      boolean not null default true,
  expires_at     timestamptz,
  created_at     timestamptz not null default now(),
  unique (business_id, code),
  constraint coupons_percent_range check (kind <> 'percent' or value between 1 and 100)
);

create index if not exists coupons_business_idx on public.coupons (business_id, created_at desc);

alter table public.coupons enable row level security;

drop policy if exists coupons_select on public.coupons;
create policy coupons_select on public.coupons
  for select to authenticated
  using (public.has_role(business_id, array['owner', 'cashier', 'kitchen']));

drop policy if exists coupons_write_owner on public.coupons;
create policy coupons_write_owner on public.coupons
  for all to authenticated
  using (public.has_role(business_id, array['owner']))
  with check (public.has_role(business_id, array['owner']));

-- ---------------------------------------------------------------------------
-- Coupon validation (shared by the app and the public ordering pages)
-- ---------------------------------------------------------------------------
create or replace function public._coupon_check(
  p_business_id uuid,
  p_code        text,
  p_subtotal_sen integer
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_coupon public.coupons;
  v_code text := upper(btrim(coalesce(p_code, '')));
  v_sub integer := greatest(0, coalesce(p_subtotal_sen, 0));
  v_discount integer := 0;
begin
  if v_code = '' then
    return jsonb_build_object(
      'valid', false, 'discount_sen', 0, 'min_spend_sen', 0,
      'message', 'Type a coupon code.'
    );
  end if;

  select * into v_coupon
  from public.coupons c
  where c.business_id = p_business_id and upper(c.code) = v_code;

  if v_coupon.id is null or not v_coupon.is_active then
    return jsonb_build_object(
      'valid', false, 'discount_sen', 0, 'min_spend_sen', 0,
      'message', 'That coupon code is not valid.'
    );
  end if;

  if v_coupon.expires_at is not null and v_coupon.expires_at <= now() then
    return jsonb_build_object(
      'valid', false, 'discount_sen', 0, 'min_spend_sen', v_coupon.min_spend_sen,
      'message', 'This coupon has expired.'
    );
  end if;

  if v_coupon.max_uses is not null and v_coupon.used_count >= v_coupon.max_uses then
    return jsonb_build_object(
      'valid', false, 'discount_sen', 0, 'min_spend_sen', v_coupon.min_spend_sen,
      'message', 'This coupon has been used up.'
    );
  end if;

  if v_sub < v_coupon.min_spend_sen then
    return jsonb_build_object(
      'valid', false, 'discount_sen', 0, 'min_spend_sen', v_coupon.min_spend_sen,
      'kind', v_coupon.kind, 'value', v_coupon.value,
      'message', 'This coupon needs a minimum spend of RM '
        || to_char(v_coupon.min_spend_sen / 100.0, 'FM999990.00') || '.'
    );
  end if;

  if v_coupon.kind = 'percent' then
    v_discount := round(v_sub::numeric * v_coupon.value / 100)::int;
  else
    v_discount := v_coupon.value;
  end if;
  v_discount := least(v_sub, greatest(0, v_discount));

  return jsonb_build_object(
    'valid', true,
    'discount_sen', v_discount,
    'min_spend_sen', v_coupon.min_spend_sen,
    'kind', v_coupon.kind,
    'value', v_coupon.value,
    'message', null
  );
end;
$$;

revoke all on function public._coupon_check(uuid, text, integer)
  from public, anon, authenticated;

create or replace function public.preview_coupon(
  p_business_id uuid,
  p_code        text,
  p_subtotal_sen integer
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not (
    public.has_role(p_business_id, array['owner', 'cashier', 'kitchen'])
    or coalesce(auth.role(), '') = 'service_role'
  ) then
    raise exception 'Not a member of this business' using errcode = '42501';
  end if;
  return public._coupon_check(p_business_id, p_code, p_subtotal_sen);
end;
$$;

revoke all on function public.preview_coupon(uuid, text, integer)
  from public, anon, authenticated;
grant execute on function public.preview_coupon(uuid, text, integer) to authenticated;

create or replace function public.preview_public_coupon(
  p_slug        text default null,
  p_table_token text default null,
  p_code        text default null,
  p_subtotal_sen integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_business_id uuid;
begin
  if p_table_token is not null and length(p_table_token) between 16 and 64 then
    select t.business_id into v_business_id
    from public.tables t
    where t.token = p_table_token and t.is_active;
  elsif p_slug is not null and length(p_slug) between 2 and 40 then
    select b.id into v_business_id
    from public.businesses b
    where b.slug = p_slug and b.status = 'active';
  end if;

  if v_business_id is null then
    return jsonb_build_object(
      'valid', false, 'discount_sen', 0, 'min_spend_sen', 0,
      'message', 'That coupon code is not valid.'
    );
  end if;
  return public._coupon_check(v_business_id, p_code, p_subtotal_sen);
end;
$$;

revoke all on function public.preview_public_coupon(text, text, text, integer)
  from public, anon, authenticated;
grant execute on function public.preview_public_coupon(text, text, text, integer)
  to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Order totals: subtotal + SST - coupon discount
-- ---------------------------------------------------------------------------
create or replace function public.order_items_sync_total()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order_id uuid := coalesce(new.order_id, old.order_id);
  v_order public.orders;
  v_business public.businesses;
  v_subtotal integer := 0;
  v_sub_non integer := 0;
  v_sub_alc integer := 0;
  v_discount integer := 0;
  v_coupon public.coupons;
  v_taxable integer := 0;
  v_taxable_non integer := 0;
  v_taxable_alc integer := 0;
  v_tax integer := 0;
  v_total integer := 0;
begin
  select * into v_order from public.orders where id = v_order_id for update;

  if v_order.id is null then
    return null;
  end if;
  if v_order.payment_status <> 'unpaid' then
    raise exception 'Items of a paid or refunded order cannot change';
  end if;

  select * into v_business from public.businesses where id = v_order.business_id;

  select
    coalesce(sum(oi.price_sen * oi.quantity), 0),
    coalesce(sum(case when not oi.is_alcoholic then oi.price_sen * oi.quantity else 0 end), 0),
    coalesce(sum(case when oi.is_alcoholic then oi.price_sen * oi.quantity else 0 end), 0)
  into v_subtotal, v_sub_non, v_sub_alc
  from public.order_items oi
  where oi.order_id = v_order_id;

  if v_subtotal < 0 then
    v_subtotal := 0;
  end if;

  -- Coupon discount, checked against the current subtotal.
  if v_order.coupon_code is not null then
    select * into v_coupon
    from public.coupons c
    where c.business_id = v_order.business_id
      and upper(c.code) = upper(v_order.coupon_code)
      and c.is_active
      and (c.expires_at is null or c.expires_at > now())
      and (c.max_uses is null or c.used_count < c.max_uses)
      and v_subtotal >= c.min_spend_sen;

    if v_coupon.id is not null then
      if v_coupon.kind = 'percent' then
        v_discount := round(v_subtotal::numeric * v_coupon.value / 100)::int;
      else
        v_discount := v_coupon.value;
      end if;
      v_discount := least(v_subtotal, greatest(0, v_discount));
    end if;
  end if;

  -- SST: 6% on normal items, 8% on alcoholic items.
  if coalesce(v_business.tax_enabled, false) then
    v_taxable := v_subtotal - v_discount;
    if v_subtotal > 0 then
      v_taxable_non := round(v_sub_non::numeric * v_taxable / v_subtotal)::int;
    end if;
    v_taxable_alc := v_taxable - v_taxable_non;
    v_tax := round(v_taxable_non::numeric * 6 / 100)::int
           + round(v_taxable_alc::numeric * 8 / 100)::int;
  end if;

  v_total := v_subtotal - v_discount + v_tax;

  update public.orders o
  set total_sen = v_total,
      discount_sen = v_discount,
      tax_sen = v_tax,
      updated_at = now()
  where o.id = v_order_id;

  return null;
end;
$$;

-- A coupon counts as used once the order is paid.
create or replace function public.orders_coupon_used()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.payment_status = 'paid'
     and old.payment_status <> 'paid'
     and new.coupon_code is not null then
    update public.coupons
    set used_count = used_count + 1
    where business_id = new.business_id
      and upper(code) = upper(new.coupon_code);
  end if;
  return null;
end;
$$;

drop trigger if exists orders_coupon_used on public.orders;
create trigger orders_coupon_used
  after update of payment_status on public.orders
  for each row execute function public.orders_coupon_used();

-- ---------------------------------------------------------------------------
-- Shared customer order line builder, now recording alcohol for SST
-- ---------------------------------------------------------------------------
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
      order_id, business_id, menu_item_id, name, price_sen, quantity, options, note, is_alcoholic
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
      nullif(left(btrim(coalesce(v_line ->> 'note', '')), 120), ''),
      v_item.is_alcoholic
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
-- Table order with optional coupon
-- ---------------------------------------------------------------------------
drop function if exists public.place_table_order(text, jsonb, text, text);

create or replace function public.place_table_order(
  p_table_token text,
  p_lines jsonb,
  p_note text,
  p_client_request_id text,
  p_coupon_code text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_table public.tables;
  v_business public.businesses;
  v_order public.orders;
  v_name text;
  v_code text;
  v_subtotal integer;
  v_check jsonb;
begin
  if p_table_token is null or length(p_table_token) < 16 or length(p_table_token) > 64 then
    raise exception 'Unknown table';
  end if;

  select t.* into v_table from public.tables t where t.token = p_table_token;
  if v_table.id is null or not v_table.is_active then
    raise exception 'Unknown table';
  end if;

  select b.* into v_business from public.businesses b where b.id = v_table.business_id;
  if v_business.status <> 'active' then
    raise exception 'This business is not taking orders now';
  end if;
  if public.business_plan(v_business.id) <> 'paid' then
    raise exception 'Table ordering needs the Pro plan';
  end if;

  v_name := left(btrim(coalesce(p_note, '')), 200);
  if p_client_request_id is not null
     and length(p_client_request_id) < 8 then
    raise exception 'Bad request id';
  end if;

  -- Offline retry: same request id, same order.
  if p_client_request_id is not null then
    select o.* into v_order
    from public.orders o
    where o.business_id = v_business.id and o.client_request_id = p_client_request_id;
    if v_order.id is not null then
      return jsonb_build_object(
        'order_token', v_order.public_token,
        'order_number', v_order.order_number,
        'total_sen', v_order.total_sen
      );
    end if;
  end if;

  v_code := nullif(upper(btrim(coalesce(p_coupon_code, ''))), '');
  if v_code is not null and length(v_code) > 30 then
    raise exception 'Bad coupon code';
  end if;

  insert into public.orders (
    business_id, source, status, payment_status, table_id, note, client_request_id, coupon_code
  )
  values (
    v_business.id, 'table', 'awaiting_payment', 'unpaid', v_table.id,
    nullif(v_name, ''), nullif(left(coalesce(p_client_request_id, ''), 100), ''), v_code
  )
  returning * into v_order;

  perform public._insert_order_lines(v_order.id, v_business.id, p_lines);

  if v_code is not null then
    select coalesce(sum(oi.price_sen * oi.quantity), 0) into v_subtotal
    from public.order_items oi where oi.order_id = v_order.id;
    v_check := public._coupon_check(v_business.id, v_code, v_subtotal);
    if coalesce((v_check ->> 'valid')::boolean, false) is not true then
      raise exception '%', coalesce(v_check ->> 'message', 'That coupon code is not valid.');
    end if;
  end if;

  select o.* into v_order from public.orders o where o.id = v_order.id;

  return jsonb_build_object(
    'order_token', v_order.public_token,
    'order_number', v_order.order_number,
    'total_sen', v_order.total_sen,
    'tax_sen', v_order.tax_sen,
    'discount_sen', v_order.discount_sen
  );
end;
$$;

revoke all on function public.place_table_order(text, jsonb, text, text, text)
  from public, anon, authenticated;
grant execute on function public.place_table_order(text, jsonb, text, text, text)
  to anon, authenticated;

-- Older callers without a coupon still work.
create or replace function public.place_table_order(
  p_table_token text,
  p_lines jsonb,
  p_note text default null,
  p_client_request_id text default null
)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select public.place_table_order(p_table_token, p_lines, p_note, p_client_request_id, null);
$$;

revoke all on function public.place_table_order(text, jsonb, text, text)
  from public, anon, authenticated;
grant execute on function public.place_table_order(text, jsonb, text, text)
  to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Pickup order with optional coupon
-- ---------------------------------------------------------------------------
drop function if exists public.place_pickup_order(text, jsonb, timestamptz, text, text, text, text);

create or replace function public.place_pickup_order(
  p_slug              text,
  p_lines             jsonb,
  p_pickup_at         timestamptz,
  p_customer_name     text,
  p_customer_phone    text,
  p_note              text,
  p_client_request_id text,
  p_coupon_code       text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_business public.businesses;
  v_settings public.preorder_settings;
  v_order public.orders;
  v_kl timestamp;
  v_today date;
  v_name text;
  v_phone text;
  v_note text;
  v_code text;
  v_subtotal integer;
  v_check jsonb;
begin
  select b.* into v_business
  from public.businesses b
  where p_slug is not null and b.slug = p_slug;

  if v_business.id is null then
    raise exception 'Unknown shop';
  end if;
  if v_business.status <> 'active' then
    raise exception 'This business is not taking orders now';
  end if;
  if public.business_plan(v_business.id) <> 'paid' then
    raise exception 'Pre-order pickup needs the Pro plan';
  end if;

  select * into v_settings
  from public.preorder_settings s
  where s.business_id = v_business.id and s.is_enabled;
  if v_settings.business_id is null then
    raise exception 'This business is not taking pickup orders now';
  end if;

  if not exists (
    select 1 from public.gateway_accounts g
    where g.business_id = v_business.id and g.provider = 'bayarcash'
  ) then
    raise exception 'This business cannot take online payment now';
  end if;

  v_name := left(btrim(coalesce(p_customer_name, '')), 60);
  if v_name = '' then
    raise exception 'A name is needed for pickup';
  end if;

  v_phone := nullif(left(btrim(coalesce(p_customer_phone, '')), 20), '');
  if v_phone is not null and v_phone !~ '^[0-9+() -]{7,20}$' then
    raise exception 'That phone number looks wrong';
  end if;

  if p_pickup_at is null then
    raise exception 'Pick a pickup time';
  end if;

  v_kl := p_pickup_at at time zone 'Asia/Kuala_Lumpur';
  v_today := (now() at time zone 'Asia/Kuala_Lumpur')::date;

  if extract(second from v_kl) <> 0 or (extract(minute from v_kl)::int % 15) <> 0 then
    raise exception 'Pick a 15-minute pickup slot';
  end if;
  if v_kl::date < v_today
     or v_kl::date > v_today + v_settings.max_days - 1 then
    raise exception 'That day is not open for pickup';
  end if;
  if v_kl::time < v_settings.open_time or v_kl::time > v_settings.last_order_time then
    raise exception 'That time is outside pickup hours';
  end if;
  if p_pickup_at < now() + make_interval(mins => v_settings.lead_minutes) then
    raise exception 'Pick a later time: the kitchen needs % minutes', v_settings.lead_minutes;
  end if;

  v_note := nullif(left(btrim(coalesce(p_note, '')), 200), '');

  if p_client_request_id is not null and length(p_client_request_id) < 8 then
    raise exception 'Bad request id';
  end if;

  if p_client_request_id is not null then
    select o.* into v_order
    from public.orders o
    where o.business_id = v_business.id and o.client_request_id = p_client_request_id;
    if v_order.id is not null then
      return jsonb_build_object(
        'order_token', v_order.public_token,
        'order_number', v_order.order_number,
        'total_sen', v_order.total_sen
      );
    end if;
  end if;

  v_code := nullif(upper(btrim(coalesce(p_coupon_code, ''))), '');
  if v_code is not null and length(v_code) > 30 then
    raise exception 'Bad coupon code';
  end if;

  insert into public.orders (
    business_id, source, status, payment_status, table_id, note, client_request_id,
    pickup_at, customer_name, customer_phone, coupon_code
  ) values (
    v_business.id, 'preorder', 'awaiting_payment', 'unpaid', null, v_note,
    nullif(left(coalesce(p_client_request_id, ''), 100), ''),
    p_pickup_at, v_name, v_phone, v_code
  )
  returning * into v_order;

  perform public._insert_order_lines(v_order.id, v_business.id, p_lines);

  if v_code is not null then
    select coalesce(sum(oi.price_sen * oi.quantity), 0) into v_subtotal
    from public.order_items oi where oi.order_id = v_order.id;
    v_check := public._coupon_check(v_business.id, v_code, v_subtotal);
    if coalesce((v_check ->> 'valid')::boolean, false) is not true then
      raise exception '%', coalesce(v_check ->> 'message', 'That coupon code is not valid.');
    end if;
  end if;

  select o.* into v_order from public.orders o where o.id = v_order.id;

  return jsonb_build_object(
    'order_token', v_order.public_token,
    'order_number', v_order.order_number,
    'total_sen', v_order.total_sen,
    'pickup_at', v_order.pickup_at,
    'tax_sen', v_order.tax_sen,
    'discount_sen', v_order.discount_sen
  );
end;
$$;

revoke all on function public.place_pickup_order(text, jsonb, timestamptz, text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.place_pickup_order(text, jsonb, timestamptz, text, text, text, text, text)
  to anon, authenticated;

-- Older callers without a coupon still work.
create or replace function public.place_pickup_order(
  p_slug              text,
  p_lines             jsonb,
  p_pickup_at         timestamptz,
  p_customer_name     text,
  p_customer_phone    text,
  p_note              text default null,
  p_client_request_id text default null
)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select public.place_pickup_order(
    p_slug, p_lines, p_pickup_at, p_customer_name, p_customer_phone,
    p_note, p_client_request_id, null
  );
$$;

revoke all on function public.place_pickup_order(text, jsonb, timestamptz, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.place_pickup_order(text, jsonb, timestamptz, text, text, text, text)
  to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Public menus: tax flag, alcohol flag, and reservation state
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
    'tax_enabled', b.tax_enabled,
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
                 'sort_order', m.sort_order,
                 'is_alcoholic', m.is_alcoholic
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
    'tax_enabled', b.tax_enabled,
    'reservation_enabled', public.business_plan(b.id) = 'paid'
      and public.is_business_active(b.id),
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
                 'sort_order', m.sort_order,
                 'is_alcoholic', m.is_alcoholic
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

-- ---------------------------------------------------------------------------
-- Table reservations (Pro feature)
-- ---------------------------------------------------------------------------
create table if not exists public.table_reservations (
  id             uuid primary key default gen_random_uuid(),
  business_id    uuid not null references public.businesses (id) on delete cascade,
  customer_name  text not null check (length(btrim(customer_name)) between 1 and 80),
  customer_phone text not null check (length(btrim(customer_phone)) between 7 and 20),
  reserved_date  date not null,
  reserved_time  time not null,
  party_size     integer not null check (party_size between 1 and 50),
  note           text,
  status         text not null default 'pending'
                 check (status in ('pending', 'confirmed', 'seated', 'cancelled')),
  created_at     timestamptz not null default now()
);

create index if not exists table_reservations_business_idx
  on public.table_reservations (business_id, reserved_date, reserved_time);

alter table public.table_reservations enable row level security;

drop policy if exists table_reservations_select on public.table_reservations;
create policy table_reservations_select on public.table_reservations
  for select to authenticated
  using (public.has_role(business_id, array['owner', 'cashier', 'kitchen']));

drop policy if exists table_reservations_write on public.table_reservations;
create policy table_reservations_write on public.table_reservations
  for all to authenticated
  using (public.has_role(business_id, array['owner', 'cashier']))
  with check (public.has_role(business_id, array['owner', 'cashier']));

create or replace function public.create_reservation(
  p_slug        text,
  p_name        text,
  p_phone       text,
  p_date        date,
  p_time        time,
  p_party_size  integer,
  p_note        text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_business public.businesses;
  v_name text;
  v_phone text;
  v_note text;
  v_row public.table_reservations;
  v_today date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
begin
  select b.* into v_business
  from public.businesses b
  where p_slug is not null and b.slug = p_slug;

  if v_business.id is null then
    raise exception 'Unknown shop';
  end if;
  if v_business.status <> 'active' then
    raise exception 'This business is not taking orders now';
  end if;
  if public.business_plan(v_business.id) <> 'paid' then
    raise exception 'Table reservations need the Pro plan';
  end if;

  v_name := left(btrim(coalesce(p_name, '')), 80);
  if v_name = '' then
    raise exception 'Type your name.';
  end if;

  v_phone := left(btrim(coalesce(p_phone, '')), 20);
  if v_phone !~ '^[0-9+() -]{7,20}$' then
    raise exception 'That phone number looks wrong.';
  end if;

  if p_date is null then
    raise exception 'Pick a date.';
  end if;
  if p_date < v_today then
    raise exception 'Pick a date from today on.';
  end if;
  if p_date > v_today + 60 then
    raise exception 'Book up to 60 days ahead.';
  end if;

  if p_time is null then
    raise exception 'Pick a time.';
  end if;

  if p_party_size is null or p_party_size < 1 or p_party_size > 50 then
    raise exception 'Party size must be between 1 and 50.';
  end if;

  v_note := nullif(left(btrim(coalesce(p_note, '')), 200), '');

  insert into public.table_reservations (
    business_id, customer_name, customer_phone, reserved_date, reserved_time, party_size, note
  ) values (
    v_business.id, v_name, v_phone, p_date, p_time, p_party_size, v_note
  )
  returning * into v_row;

  return jsonb_build_object(
    'id', v_row.id,
    'status', v_row.status,
    'reserved_date', v_row.reserved_date,
    'reserved_time', v_row.reserved_time
  );
end;
$$;

revoke all on function public.create_reservation(text, text, text, date, time, integer, text)
  from public, anon, authenticated;
grant execute on function public.create_reservation(text, text, text, date, time, integer, text)
  to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Storage bucket for the static payment QR image (owner uploads, public read)
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('payment-qr', 'payment-qr', true)
on conflict (id) do nothing;

drop policy if exists payment_qr_read on storage.objects;
create policy payment_qr_read on storage.objects
  for select
  using (bucket_id = 'payment-qr');

drop policy if exists payment_qr_write_owner on storage.objects;
create policy payment_qr_write_owner on storage.objects
  for all to authenticated
  using (
    bucket_id = 'payment-qr'
    and exists (
      select 1
      from public.memberships m
      where m.business_id::text = (storage.foldername(name))[1]
        and m.user_id = auth.uid()
        and m.role = 'owner'
        and m.status = 'active'
    )
  )
  with check (
    bucket_id = 'payment-qr'
    and exists (
      select 1
      from public.memberships m
      where m.business_id::text = (storage.foldername(name))[1]
        and m.user_id = auth.uid()
        and m.role = 'owner'
        and m.status = 'active'
    )
  );
