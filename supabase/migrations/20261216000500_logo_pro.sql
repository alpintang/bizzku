-- The business logo is a Pro feature. A Free account keeps the Dapurly
-- wordmark. The rule is checked in the database as well as in the app.

create or replace function public.businesses_logo_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (new.logo_url is distinct from old.logo_url or new.logo_size is distinct from old.logo_size)
     and public.business_plan(new.id) <> 'paid' then
    raise exception 'The business logo is a Pro feature. Go Pro to use it.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists businesses_logo_guard on public.businesses;
create trigger businesses_logo_guard
  before update of logo_url, logo_size on public.businesses
  for each row execute function public.businesses_logo_guard();

revoke all on function public.businesses_logo_guard() from public, anon, authenticated;

-- Logo files may be added or replaced only while the shop is on Pro.
drop policy if exists logos_write_owner on storage.objects;
create policy logos_write_owner on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'logos'
    and exists (
      select 1 from public.memberships m
      where m.business_id::text = (storage.foldername(name))[1]
        and m.user_id = auth.uid()
        and m.status = 'active'
        and m.role = 'owner'
        and public.business_plan(m.business_id) = 'paid'
    )
  );

drop policy if exists logos_update_owner on storage.objects;
create policy logos_update_owner on storage.objects
  for update to authenticated
  using (
    bucket_id = 'logos'
    and exists (
      select 1 from public.memberships m
      where m.business_id::text = (storage.foldername(name))[1]
        and m.user_id = auth.uid()
        and m.status = 'active'
        and m.role = 'owner'
        and public.business_plan(m.business_id) = 'paid'
    )
  );
