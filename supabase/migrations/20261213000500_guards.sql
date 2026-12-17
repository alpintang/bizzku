-- Phase 1 · tenant-safety guards that RLS alone cannot express.

-- --------------------------------------------------------------------------
-- A business can only be suspended or unsuspended by a platform admin.
-- --------------------------------------------------------------------------
create or replace function public.guard_business_status()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status is distinct from old.status and not public.is_platform_admin() then
    raise exception 'Only Dapurly staff can change a business status';
  end if;
  return new;
end;
$$;

create trigger businesses_guard_status before update on public.businesses
  for each row execute function public.guard_business_status();

-- --------------------------------------------------------------------------
-- An owner cannot be removed, demoted or changed by anyone but another owner,
-- and a business always keeps at least one active owner.
-- --------------------------------------------------------------------------
create or replace function public.guard_membership()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owners integer;
begin
  if tg_op = 'DELETE' then
    if old.role = 'owner' and old.status = 'active' then
      select count(*) into v_owners from public.memberships
      where business_id = old.business_id and role = 'owner' and status = 'active'
        and id <> old.id;
      if v_owners = 0 then
        raise exception 'A business needs at least one active owner';
      end if;
    end if;
    return old;
  end if;

  if tg_op = 'INSERT' then
    return new;
  end if;

  if new.business_id <> old.business_id then
    raise exception 'A membership cannot move to another business';
  end if;

  if old.role = 'owner' and new.role <> 'owner' then
    raise exception 'The owner role cannot be changed. Delete the membership instead';
  end if;

  if old.role = 'owner' and old.status = 'active' and new.status <> 'active' then
    select count(*) into v_owners from public.memberships
    where business_id = new.business_id and role = 'owner' and status = 'active'
      and id <> old.id;
    if v_owners = 0 then
      raise exception 'A business needs at least one active owner';
    end if;
  end if;

  return new;
end;
$$;

create trigger memberships_guard before insert or update or delete on public.memberships
  for each row execute function public.guard_membership();

-- --------------------------------------------------------------------------
-- Invited memberships cannot be self-accepted: the email must match the
-- signed-in account. claim_pending_memberships() is the only path.
-- --------------------------------------------------------------------------
create or replace function public.guard_membership_identity()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
begin
  if tg_op = 'UPDATE' and new.user_id is distinct from old.user_id then
    if new.user_id is not null and new.user_id <> auth.uid() then
      raise exception 'You can only link a membership to yourself';
    end if;
    if new.user_id = auth.uid() and lower(coalesce(new.invited_email::text, '')) <> v_email then
      raise exception 'This invite belongs to another email address';
    end if;
  end if;
  return new;
end;
$$;

create trigger memberships_guard_identity before update on public.memberships
  for each row execute function public.guard_membership_identity();

-- --------------------------------------------------------------------------
-- Suspended businesses can still read their data but cannot write new
-- business records. Owners keep read access so they can settle a bill.
-- --------------------------------------------------------------------------
create or replace function public.is_business_active(p_business_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.businesses b
    where b.id = p_business_id and b.status = 'active'
  );
$$;

create or replace function public.guard_active_business()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_business_active(coalesce(new.business_id, old.business_id)) then
    raise exception 'This business is suspended';
  end if;
  return coalesce(new, old);
end;
$$;
