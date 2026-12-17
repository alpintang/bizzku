-- The /admin screen used is_platform_admin() to decide between "staff only" and
-- the MFA gate. But that function also needs aal2, so an admin who had not yet
-- enrolled a second factor could never see the enrolment QR. This check looks at
-- the platform_admins row only. Every admin action still calls
-- is_platform_admin(), so aal2 is still required for data.

create or replace function public.is_platform_admin_member()
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select exists (select 1 from public.platform_admins a where a.user_id = auth.uid());
$$;

comment on function public.is_platform_admin_member() is
  'True when the caller has a platform_admins row. Use to show the MFA gate; never use alone for data.';

revoke all on function public.is_platform_admin_member() from public, anon;
grant execute on function public.is_platform_admin_member() to authenticated;
