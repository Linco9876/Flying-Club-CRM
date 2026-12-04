-- Existing documents belong to staff. Uploads that omit the option are shared
-- with the pilot, including uploads from existing credential forms.
alter table public.student_documents
  add column staff_only boolean not null default true;
alter table public.student_documents alter column staff_only set default false;

-- A member may register their own Storage upload, but cannot attach an
-- existing file uploaded by somebody else to a new, visible document row.
create function private.member_owns_student_document_upload(p_path text)
returns boolean language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from storage.objects o
    where o.bucket_id = 'student-documents'
      and o.name = p_path
      and o.owner_id = (select auth.uid())::text
      and (storage.foldername(o.name))[1] = (select auth.uid())::text
  );
$$;

-- The Storage delete endpoint selects rows as part of removing them. Allow
-- that operation to clean up an unlinked file without making it readable.
create function private.member_can_access_student_document_object(p_path text, p_allow_cleanup boolean)
returns boolean language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.student_documents d
    where d.storage_path = p_path
      and d.student_id = (select auth.uid())
      and not d.staff_only
  ) or (p_allow_cleanup and not exists (
    select 1 from public.student_documents d where d.storage_path = p_path
  ));
$$;

revoke all on function private.member_owns_student_document_upload(text),
  private.member_can_access_student_document_object(text, boolean) from public, anon, authenticated;
grant execute on function private.member_owns_student_document_upload(text),
  private.member_can_access_student_document_object(text, boolean) to authenticated;

alter policy "Full students and staff can read student documents"
on public.student_documents using (
  (select public.current_user_has_staff_role())
  or ((select public.current_user_has_full_portal_access()) and student_id = (select auth.uid()) and not staff_only)
);

alter policy "Full students and staff can create student documents"
on public.student_documents with check (
  uploaded_by = (select auth.uid())
  and (
    (select public.current_user_has_staff_role())
    or ((select public.current_user_has_full_portal_access()) and student_id = (select auth.uid())
      and private.member_owns_student_document_upload(storage_path))
  )
);

alter policy "Full students and staff can update student documents"
on public.student_documents using (
  (select public.current_user_has_staff_role())
  or ((select public.current_user_has_full_portal_access()) and student_id = (select auth.uid()) and not staff_only)
) with check (
  (select public.current_user_has_staff_role())
  or ((select public.current_user_has_full_portal_access()) and student_id = (select auth.uid()) and not staff_only)
);

alter policy "Full students and staff can delete student documents"
on public.student_documents using (
  (select public.current_user_has_staff_role())
  or ((select public.current_user_has_full_portal_access()) and student_id = (select auth.uid()) and not staff_only)
);

-- Sharing a row must never let its owner substitute a different file path.
revoke update on public.student_documents from authenticated;
grant update (display_name, updated_at, staff_only) on public.student_documents to authenticated;

alter policy "Full students and staff can read student document files"
on storage.objects using (
  bucket_id = 'student-documents'
  and (
    ((select public.current_user_has_staff_role()) and (select public.staff_session_has_required_assurance()))
    or (
      (select public.current_user_has_full_portal_access())
      and (storage.foldername(name))[1] = (select auth.uid())::text
      and private.member_can_access_student_document_object(name, (select storage.allow_any_operation(
        array['storage.object.delete', 'storage.object.delete_many']
      )))
    )
  )
);

alter policy "Full students and staff can delete student document files"
on storage.objects using (
  bucket_id = 'student-documents'
  and (
    ((select public.current_user_has_staff_role()) and (select public.staff_session_has_required_assurance()))
    or (
      (select public.current_user_has_full_portal_access())
      and (storage.foldername(name))[1] = (select auth.uid())::text
      and private.member_can_access_student_document_object(name, true)
    )
  )
);
