-- Phase 3 fix · a browser can hold a token for a user that no longer exists
-- (for example after `supabase db reset`). The foreign key then fails with a
-- message a user cannot act on. Refuse early with a clear code instead.

create or replace function public.create_business(p_name text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_owned integer;
begin
  if v_uid is null then
    raise exception 'Sign in first';
  end if;

  if not exists (select 1 from auth.users u where u.id = v_uid) then
    raise exception using
      message = 'Your sign-in is out of date. Sign in again.',
      errcode = '28000';
  end if;

  select count(*) into v_owned
  from public.memberships
  where user_id = v_uid and role = 'owner' and status = 'active';

  if v_owned >= 5 then
    raise exception 'You already own 5 businesses';
  end if;

  return public.create_business_internal(v_uid, p_name);
end;
$$;

revoke all on function public.create_business(text) from public, anon;
grant execute on function public.create_business(text) to authenticated;
