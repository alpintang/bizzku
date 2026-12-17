-- The business logo shows at the top left of the app. Its height is set in
-- Settings, so every device shows the same size.
alter table public.businesses
  add column if not exists logo_size smallint not null default 28;

alter table public.businesses
  drop constraint if exists businesses_logo_size_check;

alter table public.businesses
  add constraint businesses_logo_size_check check (logo_size between 16 and 96);

-- Owners may remove an old logo file when they replace or clear it.
drop policy if exists logos_delete_owner on storage.objects;
create policy logos_delete_owner on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'logos'
    and exists (
      select 1 from public.memberships m
      where m.business_id::text = (storage.foldername(name))[1]
        and m.user_id = auth.uid()
        and m.status = 'active'
        and m.role = 'owner'
    )
  );
