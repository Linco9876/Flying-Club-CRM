-- All test changes, including the replacement version, are rolled back.
begin;
select set_config('request.jwt.claims', '{"sub":"f0b05234-4be9-4791-86be-25a288fb54c3","role":"authenticated","aal":"aal2"}', true);
insert into storage.objects(bucket_id,name) values ('organisation-documents','audit-test/temporary-replacement.pdf');
do $$
declare
  old_doc public.membership_documents%rowtype;
  new_id uuid;
begin
  select * into strict old_doc from public.membership_documents
    where code='constitution' and is_current;
  new_id := public.publish_organisation_document_version(old_doc.id, old_doc.code,
    old_doc.title, 'rollback-audit-test', current_date, 'audit-test/temporary-replacement.pdf',
    'replacement.pdf', 100, 'application/pdf', false, 'Rollback test');
  if not exists (select 1 from public.membership_documents d where d.id=old_doc.id
    and not d.is_current and d.storage_path is not distinct from old_doc.storage_path
    and d.document_url is not distinct from old_doc.document_url
    and d.version=old_doc.version and d.created_at=old_doc.created_at) then
    raise exception 'Previous version was not preserved';
  end if;
  if not exists (select 1 from storage.objects where bucket_id='organisation-documents'
    and name=old_doc.storage_path) then raise exception 'Previous file was not preserved'; end if;
  if not exists (select 1 from public.membership_documents where id=new_id and is_current
    and updated_by=auth.uid()) then raise exception 'Replacement audit attribution missing'; end if;
end $$;
-- Use a non-admin authenticated identity to exercise real RLS, not owner bypass.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
do $$
begin
  if public.current_user_is_admin() then raise exception 'Test must run without admin access'; end if;
  if not exists (select 1 from public.membership_documents where version='rollback-audit-test'
    and is_current and not acknowledgement_required) then raise exception 'Member cannot read optional document'; end if;
  if not exists (select 1 from storage.objects where bucket_id='organisation-documents'
    and name='audit-test/temporary-replacement.pdf') then raise exception 'Member cannot open replacement file'; end if;
  if not exists (select 1 from public.membership_documents d join storage.objects s
    on s.bucket_id='organisation-documents' and s.name=d.storage_path
    where d.code='constitution' and not d.is_current) then raise exception 'Historical file inaccessible'; end if;
end $$;
reset role;
select 'PASS: member access, optional documents, retained historical file, version and publisher' as result;
rollback;
