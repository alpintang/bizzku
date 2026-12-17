-- The last-owner rule protects a live business. It must not block the cascade
-- delete that runs when the business row itself is removed: Postgres deletes
-- the business first, then its memberships, so the owner count is zero.
-- Without this check a business could never be deleted, even by Dapurly staff.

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
    -- Parent business already gone: this delete is part of its removal.
    if not exists (select 1 from public.businesses b where b.id = old.business_id) then
      return old;
    end if;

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

-- The membership audit row is written after the parent business is already
-- gone during a cascade, so it must not point at a missing business.
create or replace function public.audit_membership_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_business uuid := coalesce(new.business_id, old.business_id);
  v_exists boolean;
begin
  select exists (select 1 from public.businesses b where b.id = v_business) into v_exists;

  insert into public.audit_log (business_id, actor_user_id, action, target_type, target_id, details)
  values (
    case when v_exists then v_business else null end,
    auth.uid(),
    case tg_op
      when 'INSERT' then 'membership.added'
      when 'UPDATE' then 'membership.changed'
      else 'membership.removed'
    end,
    'membership',
    coalesce(new.id, old.id)::text,
    jsonb_build_object(
      'role', coalesce(new.role, old.role),
      'status', coalesce(new.status, old.status),
      'user_id', coalesce(new.user_id, old.user_id),
      'business_gone', not v_exists
    )
  );
  return null;
end;
$$;

-- Proof this path works: a staff-level delete of a business must not fail.
-- (Tested in supabase/tests/03_orders_phase2.test.sql.)
