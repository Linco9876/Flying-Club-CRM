-- Restore missing organisation document storage policies. Admin staging read allows upload cleanup before publication.
drop policy if exists "Public can read current membership document files" on storage.objects;
create policy "Public can read current membership document files"
on storage.objects for select to anon
using (
  bucket_id = 'organisation-documents'
  and exists (
    select 1
    from public.membership_documents document
    where document.storage_path = name
      and document.is_current
      and document.acknowledgement_required
  )
);

drop policy if exists "Portal users can read organisation document files" on storage.objects;
create policy "Portal users can read organisation document files"
on storage.objects for select to authenticated
using (
  bucket_id = 'organisation-documents'
  and (public.current_user_is_admin() or exists (
    select 1
    from public.membership_documents document
    where document.storage_path = name
  ))
);

drop policy if exists "Admins upload organisation document files" on storage.objects;
create policy "Admins upload organisation document files"
on storage.objects for insert to authenticated
with check (bucket_id = 'organisation-documents' and public.current_user_is_admin());

drop policy if exists "Admins update organisation document files" on storage.objects;
create policy "Admins update organisation document files"
on storage.objects for update to authenticated
using (bucket_id = 'organisation-documents' and public.current_user_is_admin())
with check (bucket_id = 'organisation-documents' and public.current_user_is_admin());

drop policy if exists "Admins delete unreferenced organisation document files" on storage.objects;
create policy "Admins delete unreferenced organisation document files"
on storage.objects for delete to authenticated
using (
  bucket_id = 'organisation-documents'
  and public.current_user_is_admin()
  and not exists (
    select 1 from public.membership_documents document where document.storage_path = name
  )
);

