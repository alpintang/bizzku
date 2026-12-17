-- Phase 5 · table ordering and online payment for customer orders.
--
-- A customer scans the QR on a table, reads the menu through a token, and places
-- an order. The order starts as awaiting_payment and unpaid, so the kitchen
-- never sees it until money is confirmed (phase 2 trigger still enforces that).
--
-- Payment happens through Bayarcash with the business's own keys, kept in Vault.
-- A pending payments row is written before the customer leaves for the payment
-- page, so a replayed callback cannot create a second payment.

-- ---------------------------------------------------------------------------
-- Public menu for one table token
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

comment on function public.get_table_menu(text) is
  'Menu for one table QR. Reads by table token only. Null when the token is unknown, the table is off, the business is suspended or the plan is free.';

revoke all on function public.get_table_menu(text) from public, anon, authenticated;
grant execute on function public.get_table_menu(text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Place a table order
-- ---------------------------------------------------------------------------
-- Prices are read from the menu, never from the client. A line that names an
-- item or option from another business is rejected. A repeated
-- p_client_request_id returns the first order instead of creating a second.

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
  v_line jsonb;
  v_item public.menu_items;
  v_option_ids uuid[];
  v_option public.item_options;
  v_option_count integer;
  v_name text;
  v_price integer;
  v_quantity integer;
  v_options jsonb;
  v_seen integer := 0;
  v_total integer := 0;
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

  if p_lines is null or jsonb_typeof(p_lines) <> 'array'
     or jsonb_array_length(p_lines) = 0
     or jsonb_array_length(p_lines) > 50 then
    raise exception 'An order needs 1 to 50 lines';
  end if;

  insert into public.orders (business_id, source, status, payment_status, table_id, note, client_request_id)
  values (v_business.id, 'table', 'awaiting_payment', 'unpaid', v_table.id, nullif(v_name, ''),
          nullif(left(coalesce(p_client_request_id, ''), 100), ''))
  returning * into v_order;

  for v_line in select jsonb_array_elements(p_lines) loop
    begin
      select m.* into v_item
      from public.menu_items m
      where m.id = (v_line ->> 'menu_item_id')::uuid
        and m.business_id = v_business.id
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
            and o.business_id = v_business.id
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
      v_order.id,
      v_business.id,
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

  select o.* into v_order from public.orders o where o.id = v_order.id;

  return jsonb_build_object(
    'order_token', v_order.public_token,
    'order_number', v_order.order_number,
    'total_sen', v_order.total_sen
  );
end;
$$;

comment on function public.place_table_order(text, jsonb, text, text) is
  'Creates a held table order from a table token. Prices come from the menu and the order waits for payment.';

revoke all on function public.place_table_order(text, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.place_table_order(text, jsonb, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Payment result from Bayarcash (service role only)
-- ---------------------------------------------------------------------------

create or replace function public.apply_order_payment(
  p_provider_ref text,
  p_callback jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_payment public.payments;
  v_order public.orders;
begin
  select p.* into v_payment
  from public.payments p
  where p.provider = 'bayarcash' and p.provider_ref = p_provider_ref
  for update;

  if v_payment.id is null then
    return;
  end if;
  if v_payment.status = 'paid' then
    return;
  end if;

  select o.* into v_order from public.orders o where o.id = v_payment.order_id for update;
  if v_order.id is null then
    return;
  end if;

  update public.payments
  set status = 'paid', raw_callback = p_callback
  where id = v_payment.id;

  update public.orders
  set payment_status = 'paid',
      status = case when status = 'awaiting_payment' then 'new' else status end
  where id = v_order.id;
end;
$$;

comment on function public.apply_order_payment(text, jsonb) is
  'Marks one gateway payment paid and releases the held order to the kitchen. Safe to call twice.';

revoke all on function public.apply_order_payment(text, jsonb) from public, anon, authenticated;
grant execute on function public.apply_order_payment(text, jsonb) to service_role;

create or replace function public.fail_order_payment(
  p_provider_ref text,
  p_callback jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.payments
  set status = 'failed', raw_callback = p_callback
  where provider = 'bayarcash' and provider_ref = p_provider_ref and status = 'pending';
end;
$$;

comment on function public.fail_order_payment(text, jsonb) is
  'Marks one pending gateway payment failed. The order stays held.';

revoke all on function public.fail_order_payment(text, jsonb) from public, anon, authenticated;
grant execute on function public.fail_order_payment(text, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- The business's own Bayarcash keys, in Vault
-- ---------------------------------------------------------------------------
-- The browser writes the keys once. It can never read them back: only the
-- service role may read the decrypted value, and only the checkout function
-- uses it.

create or replace function public.set_gateway_credentials(
  p_business_id uuid,
  p_pat text,
  p_portal_key text,
  p_secret_key text
)
returns void
language plpgsql
security definer
set search_path = public, vault
as $$
declare
  v_existing uuid;
  v_body jsonb;
begin
  if not public.has_role(p_business_id, array['owner']) then
    raise exception 'Only the owner can change payment keys' using errcode = '42501';
  end if;
  if public.business_plan(p_business_id) <> 'paid' then
    raise exception 'Online payments need the Pro plan';
  end if;
  if coalesce(btrim(p_pat), '') = ''
     or coalesce(btrim(p_portal_key), '') = ''
     or coalesce(btrim(p_secret_key), '') = '' then
    raise exception 'All three Bayarcash values are needed';
  end if;
  if length(p_pat) > 400 or length(p_portal_key) > 400 or length(p_secret_key) > 400 then
    raise exception 'A Bayarcash value is too long';
  end if;

  v_body := jsonb_build_object(
    'pat', btrim(p_pat),
    'portal_key', btrim(p_portal_key),
    'secret_key', btrim(p_secret_key)
  );

  select g.vault_secret_id into v_existing
  from public.gateway_accounts g
  where g.business_id = p_business_id and g.provider = 'bayarcash';

  if v_existing is null then
    insert into public.gateway_accounts (business_id, provider, vault_secret_id)
    select p_business_id, 'bayarcash', vault.create_secret(
      v_body::text,
      'dapurly-gateway-' || p_business_id::text,
      'Bayarcash keys for one Dapurly business'
    );
  else
    perform vault.update_secret(v_existing, v_body::text, null, null);
    update public.gateway_accounts
    set updated_at = now()
    where business_id = p_business_id and provider = 'bayarcash';
  end if;
end;
$$;

comment on function public.set_gateway_credentials(uuid, text, text, text) is
  'Owner only, paid plan. Writes the business Bayarcash keys to Vault.';

revoke all on function public.set_gateway_credentials(uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.set_gateway_credentials(uuid, text, text, text)
  to authenticated;

create or replace function public.get_gateway_credentials(p_business_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, vault
as $$
  select d.decrypted_secret::jsonb
  from public.gateway_accounts g
  join vault.decrypted_secrets d on d.id = g.vault_secret_id
  where g.business_id = p_business_id
    and g.provider = 'bayarcash';
$$;

comment on function public.get_gateway_credentials(uuid) is
  'Decrypted Bayarcash keys for one business. Service role only.';

revoke all on function public.get_gateway_credentials(uuid) from public, anon, authenticated;
grant execute on function public.get_gateway_credentials(uuid) to service_role;

-- The owner needs to know whether keys exist, not what they are.
create or replace function public.gateway_configured(p_business_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.gateway_accounts g
    where g.business_id = p_business_id
      and g.provider = 'bayarcash'
      and public.has_role(p_business_id, array['owner'])
  );
$$;

revoke all on function public.gateway_configured(uuid) from public, anon, authenticated;
grant execute on function public.gateway_configured(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Status page: table label and whether the customer can still pay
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
