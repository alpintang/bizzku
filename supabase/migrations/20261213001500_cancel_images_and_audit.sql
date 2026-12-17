-- ---------------------------------------------------------------------------
-- Cancel an order, menu photos, and more audit rows.
-- ---------------------------------------------------------------------------

-- Why an order was cancelled. Shown in the audit log.
alter table public.orders add column cancel_reason text;

-- ---------------------------------------------------------------------------
-- One writer for the existing audit_log rows.
-- ---------------------------------------------------------------------------
-- The row keeps the actor role and email, so the Audit screen can name the
-- person without reading auth.users from the browser.

create or replace function public.log_audit(
  p_business_id uuid,
  p_action text,
  p_target_type text,
  p_target_id text,
  p_details jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_email text;
begin
  if v_uid is not null then
    select m.role into v_role
    from public.memberships m
    where m.business_id = p_business_id
      and m.user_id = v_uid
      and m.status = 'active'
    limit 1;

    select u.email::text into v_email from auth.users u where u.id = v_uid;
  end if;

  insert into public.audit_log (
    business_id, actor_user_id, actor_role, action, target_type, target_id, details
  )
  values (
    p_business_id,
    v_uid,
    v_role,
    p_action,
    p_target_type,
    p_target_id,
    coalesce(p_details, '{}'::jsonb)
      || jsonb_build_object('actor_email', v_email)
  );
end;
$$;

revoke all on function public.log_audit(uuid, text, text, text, jsonb)
  from public, anon, authenticated;

-- Orders: created, status change, cancel. Payment changes already have a trigger.
create or replace function public.audit_order_lifecycle()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    perform public.log_audit(
      new.business_id, 'order.created', 'order', new.id::text,
      jsonb_build_object(
        'order_number', new.order_number,
        'source', new.source,
        'status', new.status,
        'total_sen', new.total_sen
      )
    );
    return new;
  end if;

  if new.status is distinct from old.status then
    perform public.log_audit(
      new.business_id,
      case when new.status = 'cancelled' then 'order.cancelled' else 'order.status_changed' end,
      'order', new.id::text,
      jsonb_build_object(
        'order_number', new.order_number,
        'from', old.status,
        'to', new.status,
        'total_sen', new.total_sen,
        'payment_status', new.payment_status,
        'reason', new.cancel_reason
      )
    );
  end if;

  return new;
end;
$$;

create trigger audit_order_lifecycle
  after insert or update on public.orders
  for each row execute function public.audit_order_lifecycle();

-- Menu items: added, changed, removed.
create or replace function public.audit_menu_item_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_business uuid := coalesce(new.business_id, old.business_id);
  v_id uuid := coalesce(new.id, old.id);
begin
  if tg_op = 'INSERT' then
    perform public.log_audit(
      v_business, 'menu.item.created', 'menu_item', v_id::text,
      jsonb_build_object('name', new.name, 'price_sen', new.price_sen)
    );
    return null;
  end if;

  if tg_op = 'DELETE' then
    perform public.log_audit(
      v_business, 'menu.item.deleted', 'menu_item', v_id::text,
      jsonb_build_object('name', old.name, 'price_sen', old.price_sen)
    );
    return null;
  end if;

  if new.name is distinct from old.name
     or new.price_sen is distinct from old.price_sen
     or new.is_active is distinct from old.is_active
     or new.category_id is distinct from old.category_id
     or new.image_url is distinct from old.image_url then
    perform public.log_audit(
      v_business, 'menu.item.updated', 'menu_item', v_id::text,
      jsonb_build_object(
        'name', new.name,
        'from', jsonb_build_object(
          'name', old.name,
          'price_sen', old.price_sen,
          'is_active', old.is_active,
          'category_id', old.category_id,
          'image_url', old.image_url
        ),
        'to', jsonb_build_object(
          'name', new.name,
          'price_sen', new.price_sen,
          'is_active', new.is_active,
          'category_id', new.category_id,
          'image_url', new.image_url
        )
      )
    );
  end if;

  return null;
end;
$$;

create trigger audit_menu_item_change
  after insert or update or delete on public.menu_items
  for each row execute function public.audit_menu_item_change();

-- ---------------------------------------------------------------------------
-- Cancel an order
-- ---------------------------------------------------------------------------
-- A paid cash order is refunded in the same step. A paid online order must be
-- refunded in Bayarcash first, because the money left through the gateway.

create or replace function public.cancel_order(p_order_id uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders;
  v_payment public.payments;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  select * into v_order from public.orders where id = p_order_id for update;

  if not found then
    raise exception 'Order not found';
  end if;

  if not public.has_role(v_order.business_id, array['owner', 'cashier']) then
    raise exception 'You cannot cancel this order';
  end if;

  if v_order.status = 'cancelled' then
    return;
  end if;

  if v_order.status = 'completed' then
    raise exception 'A collected order cannot be cancelled';
  end if;

  if v_order.payment_status = 'paid' then
    select * into v_payment
    from public.payments
    where order_id = p_order_id and status = 'paid'
    order by created_at desc
    limit 1;

    if not found then
      raise exception 'This paid order has no payment record';
    end if;

    if v_payment.provider <> 'cash' then
      raise exception 'Refund this order in Bayarcash first, then cancel it';
    end if;

    update public.payments set status = 'refunded' where id = v_payment.id;

    update public.orders
    set status = 'cancelled',
        payment_status = 'refunded',
        cancel_reason = v_reason
    where id = p_order_id;

    return;
  end if;

  update public.orders
  set status = 'cancelled',
      cancel_reason = v_reason
  where id = p_order_id;
end;
$$;

revoke all on function public.cancel_order(uuid, text) from public, anon;
grant execute on function public.cancel_order(uuid, text) to authenticated;

comment on function public.cancel_order(uuid, text) is
  'Cancels an open order. A paid cash order is marked refunded in the same step.';

-- ---------------------------------------------------------------------------
-- Menu photos
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public)
values ('menu-images', 'menu-images', true)
on conflict (id) do nothing;

create policy menu_images_read
  on storage.objects
  for select
  using (bucket_id = 'menu-images');

-- The folder name must be the business id, so one owner cannot write into
-- another business's folder.
create policy menu_images_write_owner
  on storage.objects
  for all to authenticated
  using (
    bucket_id = 'menu-images'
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
    bucket_id = 'menu-images'
    and exists (
      select 1
      from public.memberships m
      where m.business_id::text = (storage.foldername(name))[1]
        and m.user_id = auth.uid()
        and m.role = 'owner'
        and m.status = 'active'
    )
  );
