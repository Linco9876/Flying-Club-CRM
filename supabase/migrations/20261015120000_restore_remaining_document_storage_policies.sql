-- Restore storage policies lost from the deployed database. Keep buckets private and enforce staff MFA.

drop policy if exists "Portal read aircraft document files" on storage.objects;
create policy "Portal read aircraft document files" on storage.objects for select to authenticated
using (bucket_id = 'aircraft-documents' and (public.current_user_has_full_portal_access()))
;

drop policy if exists "Authorised insert aircraft document files" on storage.objects;
create policy "Authorised insert aircraft document files" on storage.objects for insert to authenticated
with check (bucket_id = 'aircraft-documents' and (public.current_user_is_admin()))
;

drop policy if exists "Authorised update aircraft document files" on storage.objects;
create policy "Authorised update aircraft document files" on storage.objects for update to authenticated
using (bucket_id = 'aircraft-documents' and (public.current_user_is_admin()))
with check (bucket_id = 'aircraft-documents' and (public.current_user_is_admin()))
;

drop policy if exists "Authorised delete aircraft document files" on storage.objects;
create policy "Authorised delete aircraft document files" on storage.objects for delete to authenticated
using (bucket_id = 'aircraft-documents' and (public.current_user_is_admin()))
;

drop policy if exists "Portal read safety document files" on storage.objects;
create policy "Portal read safety document files" on storage.objects for select to authenticated
using (bucket_id = 'safety-documents' and (public.current_user_has_full_portal_access()))
;

drop policy if exists "Authorised insert safety document files" on storage.objects;
create policy "Authorised insert safety document files" on storage.objects for insert to authenticated
with check (bucket_id = 'safety-documents' and (public.staff_session_has_required_assurance() and exists (select 1 from public.user_roles ur where ur.user_id = (select auth.uid()) and ur.role in ('admin','instructor','senior_instructor'))))
;

drop policy if exists "Authorised delete safety document files" on storage.objects;
create policy "Authorised delete safety document files" on storage.objects for delete to authenticated
using (bucket_id = 'safety-documents' and (public.staff_session_has_required_assurance() and exists (select 1 from public.user_roles ur where ur.user_id = (select auth.uid()) and ur.role in ('admin','instructor','senior_instructor'))))
;

drop policy if exists "Portal read training lesson assets" on storage.objects;
create policy "Portal read training lesson assets" on storage.objects for select to authenticated
using (bucket_id = 'training-lesson-assets' and (auth.uid() is not null))
;

drop policy if exists "Authorised insert training lesson assets" on storage.objects;
create policy "Authorised insert training lesson assets" on storage.objects for insert to authenticated
with check (bucket_id = 'training-lesson-assets' and (public.staff_session_has_required_assurance() and exists (select 1 from public.user_roles ur where ur.user_id = (select auth.uid()) and ur.role in ('admin','instructor','senior_instructor'))))
;

drop policy if exists "Authorised update training lesson assets" on storage.objects;
create policy "Authorised update training lesson assets" on storage.objects for update to authenticated
using (bucket_id = 'training-lesson-assets' and (public.staff_session_has_required_assurance() and exists (select 1 from public.user_roles ur where ur.user_id = (select auth.uid()) and ur.role in ('admin','instructor','senior_instructor'))))
with check (bucket_id = 'training-lesson-assets' and (public.staff_session_has_required_assurance() and exists (select 1 from public.user_roles ur where ur.user_id = (select auth.uid()) and ur.role in ('admin','instructor','senior_instructor'))))
;

drop policy if exists "Authorised delete training lesson assets" on storage.objects;
create policy "Authorised delete training lesson assets" on storage.objects for delete to authenticated
using (bucket_id = 'training-lesson-assets' and (public.staff_session_has_required_assurance() and exists (select 1 from public.user_roles ur where ur.user_id = (select auth.uid()) and ur.role in ('admin','instructor','senior_instructor'))))
;

drop policy if exists "Portal read defect attachments" on storage.objects;
create policy "Portal read defect attachments" on storage.objects for select to authenticated
using (bucket_id = 'defect-attachments' and (public.current_user_has_full_portal_access()))
;

drop policy if exists "Authorised insert defect attachments" on storage.objects;
create policy "Authorised insert defect attachments" on storage.objects for insert to authenticated
with check (bucket_id = 'defect-attachments' and (public.current_user_has_full_portal_access() and public.staff_session_has_required_assurance()))
;

drop policy if exists "Staff update defect attachments" on storage.objects;
create policy "Staff update defect attachments" on storage.objects for update to authenticated
using (bucket_id = 'defect-attachments' and (public.current_user_has_staff_role() and public.staff_session_has_required_assurance()))
with check (bucket_id = 'defect-attachments' and (public.current_user_has_staff_role() and public.staff_session_has_required_assurance()))
;

drop policy if exists "Owners and staff clean up defect attachments" on storage.objects;
create policy "Owners and staff clean up defect attachments" on storage.objects for delete to authenticated
using (bucket_id = 'defect-attachments' and (public.staff_session_has_required_assurance() and (owner_id = (select auth.uid())::text or public.current_user_has_staff_role())))
;

drop policy if exists "Admins can insert aircraft documents" on public.aircraft_documents;
create policy "Admins can insert aircraft documents" on public.aircraft_documents for insert to authenticated
with check (public.current_user_is_admin())
;

drop policy if exists "Admins can update aircraft documents" on public.aircraft_documents;
create policy "Admins can update aircraft documents" on public.aircraft_documents for update to authenticated
using (public.current_user_is_admin())
with check (public.current_user_is_admin())
;

drop policy if exists "Admins can delete aircraft documents" on public.aircraft_documents;
create policy "Admins can delete aircraft documents" on public.aircraft_documents for delete to authenticated
using (public.current_user_is_admin())
;
