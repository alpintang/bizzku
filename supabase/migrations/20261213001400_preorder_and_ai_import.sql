-- Phase 6 · pre-order pickup and AI menu import.
--
-- A customer opens /p/<business slug>, picks a pickup time and sends an order.
-- The order starts as awaiting_payment and unpaid, so the kitchen never sees it
-- until an online payment is confirmed. Pickup needs the Pro plan and the
-- business's own Bayarcash keys, because there is no counter to pay at.
--
-- An owner can turn a photo of a printed menu into menu rows. Gemini reads the
-- photo in an Edge Function. The month's import count is kept in
-- ai_import_usage and reserved by a database function, so two tabs cannot use
-- more imports than the plan allows.

-- ---------------------------------------------------------------------------
-- Orders: pickup time and contact
-- ---------------------------------------------------------------------------

alter table public.orders
  add column pickup_at      timestamptz,
  add column customer_name  text,
  add column customer_phone text;

alter table public.orders
  add constraint orders_customer_name_len
    check (customer_name is null or length(btrim(customer_name)) between 1 and 60),
  add constraint orders_customer_phone_shape
    check (customer_phone is null or customer_phone ~ '^[0-9+() -]{7,20}$'),
  add constraint orders_pickup_only_customer
    check (pickup_at is null or source in ('pickup', 'preorder'));

create index orders_pickup_idx
  on public.orders (business_id, pickup_at) where pickup_at is not null;

comment on column public.orders.pickup_at is
  'Pickup time for a pre-order. Null for counter and table orders.';

-- ---------------------------------------------------------------------------
-- Pre-order settings, one row per business
-- ---------------------------------------------------------------------------

create table public.preorder_settings (
  business_id     uuid primary key references public.businesses (id) on delete cascade,
  is_enabled      boolean not null default false,
  open_time       time not null default '10:00',
  last_order_time time not null default '20:30',
  lead_minutes    integer not null default 30 check (lead_minutes between 15 and 240),
  max_days        integer not null default 2 check (max_days between 1 and 14),
  updated_at      timestamptz not null default now(),
  constraint preorder_hours_order check (last_order_time > open_time)
);

comment on table public.preorder_settings is
  'Pickup window for one business. Slots are 15-minute steps inside open_time..last_order_time.';

alter table public.preorder_settings enable row level security;
grant select, update on public.preorder_settings to authenticated;

create policy preorder_settings_select on public.preorder_settings
  for select to authenticated
  using (public.has_role(business_id, array['owner']));

create policy preorder_settings_update on public.preorder_settings
  for update to authenticated
  using (public.has_role(business_id, array['owner']))
  with check (public.has_role(business_id, array['owner']));

create or replace function public.set_preorder_settings(
  p_business_id     uuid,
  p_is_enabled      boolean,
  p_open_time       time,
  p_last_order_time time,
  p_lead_minutes    integer,
  p_max_days        integer
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_role(p_business_id, array['owner']) then
    raise exception 'Only the owner can change pickup settings' using errcode = '42501';
  end if;

  if p_is_enabled and public.business_plan(p_business_id) <> 'paid' then
    raise exception 'Pre-order pickup needs the Pro plan';
  end if;

  if p_open_time is null or p_last_order_time is null or p_last_order_time <= p_open_time then
    raise exception 'The closing time must be later than the opening time';
  end if;

  if p_lead_minutes is null or p_lead_minutes < 15 or p_lead_minutes > 240 then
    raise exception 'The prep time must be between 15 and 240 minutes';
  end if;

  if p_max_days is null or p_max_days < 1 or p_max_days > 14 then
    raise exception 'Pickup can be open for 1 to 14 days ahead';
  end if;

  insert into public.preorder_settings as s
    (business_id, is_enabled, open_time, last_order_time, lead_minutes, max_days)
  values
    (p_business_id, coalesce(p_is_enabled, false), p_open_time, p_last_order_time,
     p_lead_minutes, p_max_days)
  on conflict (business_id) do update
  set is_enabled      = excluded.is_enabled,
      open_time       = excluded.open_time,
      last_order_time = excluded.last_order_time,
      lead_minutes    = excluded.lead_minutes,
      max_days        = excluded.max_days,
      updated_at      = now();
end;
$$;

comment on function public.set_preorder_settings(uuid, boolean, time, time, integer, integer) is
  'Owner only. Turning pickup on needs the Pro plan.';

revoke all on function public.set_preorder_settings(uuid, boolean, time, time, integer, integer)
  from public, anon, authenticated;
grant execute on function public.set_preorder_settings(uuid, boolean, time, time, integer, integer)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Price authority: one shared line builder for every customer order
-- ---------------------------------------------------------------------------
-- Both the table order and the pickup order use this. Prices come from the menu.
-- An item or option from another business is rejected. The order total is then
-- recalculated by the order_items_sync_total trigger.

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
  v_option public.item_options;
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
          select o.* from public.item_options o
          where o.id = any (v_option_ids)
            and o.menu_item_id = v_item.id
            and o.business_id = p_business_id
            and o.is_active
          order by o.sort_order, o.name
        loop
          v_price := v_price + v_option.price_delta_sen;
          v_options := v_options || jsonb_build_array(
            jsonb_build_object('name', v_option.name, 'price_delta_sen', v_option.price_delta_sen)
          );
        end loop;

        -- A caller cannot smuggle in an option id that did not match.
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

comment on function public._insert_order_lines(uuid, uuid, jsonb) is
  'Internal. Validates lines against the menu and inserts them. Prices never come from the client.';

revoke all on function public._insert_order_lines(uuid, uuid, jsonb)
  from public, anon, authenticated;

-- The table order keeps its exact public behaviour, now with the shared lines.
create or replace function public.place_table_order(
  p_table_token text,
  p_lines jsonb,
  p_note text default null,
  p_client_request_id text default null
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

  insert into public.orders (business_id, source, status, payment_status, table_id, note, client_request_id)
  values (v_business.id, 'table', 'awaiting_payment', 'unpaid', v_table.id, nullif(v_name, ''),
          nullif(left(coalesce(p_client_request_id, ''), 100), ''))
  returning * into v_order;

  perform public._insert_order_lines(v_order.id, v_business.id, p_lines);

  select o.* into v_order from public.orders o where o.id = v_order.id;

  return jsonb_build_object(
    'order_token', v_order.public_token,
    'order_number', v_order.order_number,
    'total_sen', v_order.total_sen
  );
end;
$$;

revoke all on function public.place_table_order(text, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.place_table_order(text, jsonb, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Public menu for one business slug (pre-order page)
-- ---------------------------------------------------------------------------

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

comment on function public.get_public_menu(text) is
  'Menu and pickup state for one business slug. Null when the shop is unknown, suspended or on the free plan.';

revoke all on function public.get_public_menu(text) from public, anon, authenticated;
grant execute on function public.get_public_menu(text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Pickup slots: 15-minute steps in Kuala Lumpur time
-- ---------------------------------------------------------------------------

create or replace function public.get_pickup_slots(p_slug text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with b as (
    select bus.id
    from public.businesses bus
    where p_slug is not null
      and bus.slug = p_slug
      and bus.status = 'active'
      and public.business_plan(bus.id) = 'paid'
      and exists (
        select 1 from public.gateway_accounts g
        where g.business_id = bus.id and g.provider = 'bayarcash'
      )
  ),
  s as (
    select ps.*
    from public.preorder_settings ps
    join b on b.id = ps.business_id
    where ps.is_enabled
  ),
  days as (
    select ((now() at time zone 'Asia/Kuala_Lumpur')::date + d) as day
    from s, generate_series(0, s.max_days - 1) as d
  )
  select coalesce(jsonb_agg(to_jsonb(x.slot_at) order by x.slot_at), '[]'::jsonb)
  from (
    select gs as slot_at
    from days d
    cross join s
    cross join lateral generate_series(
      d.day + s.open_time,
      d.day + s.last_order_time,
      interval '15 minutes'
    ) gs
    where gs >= now() + make_interval(mins => s.lead_minutes)
  ) x;
$$;

comment on function public.get_pickup_slots(text) is
  'Bookable pickup times for one slug. Empty when pickup is off, unpaid or without payment keys.';

revoke all on function public.get_pickup_slots(text) from public, anon, authenticated;
grant execute on function public.get_pickup_slots(text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Place one pickup order
-- ---------------------------------------------------------------------------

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

  insert into public.orders (
    business_id, source, status, payment_status, table_id, note, client_request_id,
    pickup_at, customer_name, customer_phone
  ) values (
    v_business.id, 'preorder', 'awaiting_payment', 'unpaid', null, v_note,
    nullif(left(coalesce(p_client_request_id, ''), 100), ''),
    p_pickup_at, v_name, v_phone
  )
  returning * into v_order;

  perform public._insert_order_lines(v_order.id, v_business.id, p_lines);

  select o.* into v_order from public.orders o where o.id = v_order.id;

  return jsonb_build_object(
    'order_token', v_order.public_token,
    'order_number', v_order.order_number,
    'total_sen', v_order.total_sen,
    'pickup_at', v_order.pickup_at
  );
end;
$$;

comment on function public.place_pickup_order(text, jsonb, timestamptz, text, text, text, text) is
  'Creates a held pickup order from a slug and a slot. Needs Pro, pickup on and payment keys.';

revoke all on function public.place_pickup_order(text, jsonb, timestamptz, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.place_pickup_order(text, jsonb, timestamptz, text, text, text, text)
  to anon, authenticated;

-- ---------------------------------------------------------------------------
-- AI import quota
-- ---------------------------------------------------------------------------
-- The counter is reserved before the Gemini call and given back if that call
-- fails, so a browser cannot spend more imports than the plan allows.

create or replace function public.reserve_ai_import(p_business_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_month date := date_trunc('month', (now() at time zone 'Asia/Kuala_Lumpur')::date)::date;
  v_limit integer;
  v_count integer;
begin
  if not (
    public.has_role(p_business_id, array['owner'])
    or coalesce(auth.role(), '') = 'service_role'
  ) then
    raise exception 'Only the owner can import a menu' using errcode = '42501';
  end if;

  if not public.is_business_active(p_business_id) then
    raise exception 'This business is suspended' using errcode = '42501';
  end if;

  v_limit := public.plan_ai_limit(p_business_id);

  insert into public.ai_import_usage (business_id, month, count)
  values (p_business_id, v_month, 0)
  on conflict (business_id, month) do nothing;

  select u.count into v_count
  from public.ai_import_usage u
  where u.business_id = p_business_id and u.month = v_month
  for update;

  if v_count >= v_limit then
    raise exception 'The monthly AI import limit is used up';
  end if;

  update public.ai_import_usage
  set count = count + 1, updated_at = now()
  where business_id = p_business_id and month = v_month;

  return v_limit - (v_count + 1);
end;
$$;

comment on function public.reserve_ai_import(uuid) is
  'Takes one AI import from this month. Returns the imports left after the take.';

revoke all on function public.reserve_ai_import(uuid) from public, anon, authenticated;
grant execute on function public.reserve_ai_import(uuid) to authenticated, service_role;

-- Service role only: the Edge Function gives a failed import back.
create or replace function public.refund_ai_import(p_business_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.ai_import_usage u
  set count = greatest(u.count - 1, 0), updated_at = now()
  where u.business_id = p_business_id
    and u.month = date_trunc('month', (now() at time zone 'Asia/Kuala_Lumpur')::date)::date;
$$;

revoke all on function public.refund_ai_import(uuid) from public, anon, authenticated;
grant execute on function public.refund_ai_import(uuid) to service_role;

create or replace function public.ai_import_remaining(p_business_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select greatest(
    public.plan_ai_limit(p_business_id) - coalesce((
      select u.count
      from public.ai_import_usage u
      where u.business_id = p_business_id
        and u.month = date_trunc('month', (now() at time zone 'Asia/Kuala_Lumpur')::date)::date
    ), 0),
    0
  )
  where public.has_role(p_business_id, array['owner'])
     or coalesce(auth.role(), '') = 'service_role';
$$;

revoke all on function public.ai_import_remaining(uuid) from public, anon, authenticated;
grant execute on function public.ai_import_remaining(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Status page: pickup time
-- ---------------------------------------------------------------------------

create or replace function public.get_public_order(p_token text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'business_name', b.name,
    'business_slug', b.slug::text,
    'order_number', o.order_number,
    'source', o.source,
    'status', o.status,
    'payment_status', o.payment_status,
    'total_sen', o.total_sen,
    'note', o.note,
    'table_label', t.label,
    'pickup_at', o.pickup_at,
    'online_payment', o.payment_status = 'unpaid'
      and o.status = 'awaiting_payment'
      and public.business_plan(b.id) = 'paid'
      and public.is_business_active(b.id)
      and exists (
        select 1 from public.gateway_accounts g
        where g.business_id = b.id and g.provider = 'bayarcash'
      ),
    'created_at', o.created_at,
    'updated_at', o.updated_at,
    'items', coalesce((
      select jsonb_agg(
               jsonb_build_object(
                 'name', oi.name,
                 'quantity', oi.quantity,
                 'price_sen', oi.price_sen,
                 'options', oi.options
               )
               order by oi.id
             )
      from public.order_items oi
      where oi.order_id = o.id
    ), '[]'::jsonb)
  )
  from public.orders o
  join public.businesses b on b.id = o.business_id
  left join public.tables t on t.id = o.table_id
  where p_token is not null
    and length(p_token) between 16 and 64
    and o.public_token = p_token;
$$;

revoke all on function public.get_public_order(text) from public, anon, authenticated;
grant execute on function public.get_public_order(text) to anon, authenticated;
