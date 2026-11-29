drop policy if exists "CFIs can upload instructor compliance forms" on storage.objects;
create policy "CFIs can upload instructor compliance forms" on storage.objects for insert to authenticated
with check (bucket_id='instructor-compliance-forms' and public.current_user_is_cfi()
and exists(select 1 from public.users u where u.id::text=(storage.foldername(objects.name))[1]
and coalesce(u.is_active,true) and coalesce(u.portal_access_scope,'full')='full'));
drop policy if exists "CFIs can update instructor compliance forms" on storage.objects;
create policy "CFIs can update instructor compliance forms" on storage.objects for update to authenticated
using(bucket_id='instructor-compliance-forms' and public.current_user_is_cfi())
with check(bucket_id='instructor-compliance-forms' and public.current_user_is_cfi()
and exists(select 1 from public.users u where u.id::text=(storage.foldername(objects.name))[1]
and coalesce(u.is_active,true) and coalesce(u.portal_access_scope,'full')='full'));
