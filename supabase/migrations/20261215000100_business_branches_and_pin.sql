-- Several businesses per owner (branches), a 6-digit PIN lock, rename and
-- delete. The limit on the Free plan is 3 businesses per owner.

-- ---------------------------------------------------------------------------
-- PIN storage
-- ---------------------------------------------------------------------------
-- The hash lives in its own table with RLS on and no policy, so only the
-- SECURITY DEFINER functions below can read or write it. The browser can never
-- select the hash through the API.
create table public.business_pins (
  business_id uuid primary key references public.businesses (id) on delete cascade,
  pin_hash    text not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

comment on table public.business_pins is
  'Bcrypt hash of a business''s 6-digit PIN. No client policy exists.';

alter table public.business_pins enable row level security;

create trigger business_pins_touch before update on public.business_pins
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Owner check used by every function below
-- ---------------------------------------------------------------------------
create or replace function public.require_business_owner(p_business_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if p_business_id is null or not public.has_role(p_business_id, array['owner']) then
    raise exception 'Only the owner can do this' using errcode = '42501';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- PIN status and changes
-- ---------------------------------------------------------------------------
create or replace function public.business_pin_enabled(p_business_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
      select 1 from public.business_pins p where p.business_id = p_business_id
    )
    and public.has_role(p_business_id, array['owner']);
$$;

-- True when the typed PIN matches. A wrong PIN is a false, never an error, so
-- the app can count tries itself.
create or replace function public.verify_business_pin(p_business_id uuid, p_pin text)
returns boolean
language sql
stable
security definer
set search_path = public, extensions
as $$
  select public.has_role(p_business_id, array['owner'])
    and exists (
      select 1
      from public.business_pins p
      where p.business_id = p_business_id
        and p.pin_hash = extensions.crypt(coalesce(p_pin, ''), p.pin_hash)
    );
$$;

-- Turns the PIN on or changes it. A null p_pin turns it off. When a PIN already
-- exists, p_current_pin must match it.
create or replace function public.set_business_pin(
  p_business_id uuid,
  p_pin text,
  p_current_pin text default null
)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_existing text;
begin
  perform public.require_business_owner(p_business_id);

  select pin_hash into v_existing
  from public.business_pins
  where business_id = p_business_id;

  if v_existing is not null then
    if coalesce(p_current_pin, '') = ''
       or extensions.crypt(p_current_pin, v_existing) <> v_existing then
      raise exception 'The current PIN is not correct';
    end if;
  end if;

  if p_pin is null then
    delete from public.business_pins where business_id = p_business_id;

    insert into public.audit_log (business_id, actor_user_id, actor_role, action, target_type, target_id)
    values (p_business_id, auth.uid(), 'owner', 'business.pin_disabled', 'business', p_business_id::text);

    return false;
  end if;

  if p_pin !~ '^[0-9]{6}$' then
    raise exception 'The PIN must be 6 digits';
  end if;

  insert into public.business_pins (business_id, pin_hash)
  values (p_business_id, extensions.crypt(p_pin, extensions.gen_salt('bf')))
  on conflict (business_id)
    do update set pin_hash = excluded.pin_hash, updated_at = now();

  insert into public.audit_log (business_id, actor_user_id, actor_role, action, target_type, target_id)
  values (p_business_id, auth.uid(), 'owner', 'business.pin_changed', 'business', p_business_id::text);

  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- Delete a business. The owner types its exact name and, when a PIN is on,
-- the PIN. Everything that belongs to the business goes with it.
-- ---------------------------------------------------------------------------
create or replace function public.delete_business(
  p_business_id uuid,
  p_confirm_name text,
  p_pin text default null
)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_name text;
  v_pin_hash text;
begin
  perform public.require_business_owner(p_business_id);

  select name into v_name from public.businesses where id = p_business_id;
  if v_name is null then
    raise exception 'This business no longer exists';
  end if;

  if btrim(coalesce(p_confirm_name, '')) <> v_name then
    raise exception 'Type the business name exactly to confirm';
  end if;

  select pin_hash into v_pin_hash
  from public.business_pins
  where business_id = p_business_id;

  if v_pin_hash is not null then
    if coalesce(p_pin, '') = ''
       or extensions.crypt(p_pin, v_pin_hash) <> v_pin_hash then
      raise exception 'The PIN is not correct';
    end if;
  end if;

  delete from public.businesses where id = p_business_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- The Free plan allows 3 businesses per owner. A paid business lifts the cap.
-- ---------------------------------------------------------------------------
create or replace function public.create_business(p_name text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_owned integer;
  v_paid boolean;
begin
  if v_uid is null then
    raise exception 'Sign in first';
  end if;

  select count(*) into v_owned
  from public.memberships
  where user_id = v_uid and role = 'owner' and status = 'active';

  select exists (
    select 1
    from public.memberships m
    join public.subscriptions s on s.business_id = m.business_id
    where m.user_id = v_uid
      and m.role = 'owner'
      and m.status = 'active'
      and s.paid_until > now()
  ) into v_paid;

  if not v_paid and v_owned >= 3 then
    raise exception 'The Free plan allows 3 businesses. Delete one, or go Pro to add more.'
      using errcode = 'P0001';
  end if;

  if v_owned >= 25 then
    raise exception 'You already own 25 businesses';
  end if;

  return public.create_business_internal(v_uid, p_name);
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants: signed-in owners only, nothing for anonymous callers.
-- ---------------------------------------------------------------------------
revoke all on function public.require_business_owner(uuid) from public, anon;
revoke all on function public.business_pin_enabled(uuid) from public, anon;
revoke all on function public.verify_business_pin(uuid, text) from public, anon;
revoke all on function public.set_business_pin(uuid, text, text) from public, anon;
revoke all on function public.delete_business(uuid, text, text) from public, anon;

grant execute on function public.require_business_owner(uuid) to authenticated;
grant execute on function public.business_pin_enabled(uuid) to authenticated;
grant execute on function public.verify_business_pin(uuid, text) to authenticated;
grant execute on function public.set_business_pin(uuid, text, text) to authenticated;
grant execute on function public.delete_business(uuid, text, text) to authenticated;
