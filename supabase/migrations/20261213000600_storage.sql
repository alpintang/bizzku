-- Phase 1 · private by default storage. Paths always start with business_id/.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('logos', 'logos', true, 2097152, array['image/png', 'image/jpeg', 'image/webp']),
  ('menu-uploads', 'menu-uploads', false, 5242880, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

-- Logos: anyone may read (public bucket), only owners of that business may write.
create policy logos_read on storage.objects
  for select to public
  using (bucket_id = 'logos');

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
    )
  );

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
    )
  );

-- Menu photos for AI import: private, owners on the paid plan, 5 MB.
create policy menu_uploads_select_owner on storage.objects
  for select to authenticated
  using (
    bucket_id = 'menu-uploads'
    and exists (
      select 1 from public.memberships m
      where m.business_id::text = (storage.foldername(name))[1]
        and m.user_id = auth.uid()
        and m.status = 'active'
        and m.role = 'owner'
    )
  );

create policy menu_uploads_insert_owner_paid on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'menu-uploads'
    and exists (
      select 1 from public.memberships m
      where m.business_id::text = (storage.foldername(name))[1]
        and m.user_id = auth.uid()
        and m.status = 'active'
        and m.role = 'owner'
        and public.business_plan(m.business_id) = 'paid'
    )
  );

create policy menu_uploads_delete_owner on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'menu-uploads'
    and exists (
      select 1 from public.memberships m
      where m.business_id::text = (storage.foldername(name))[1]
        and m.user_id = auth.uid()
        and m.status = 'active'
        and m.role = 'owner'
    )
  );
