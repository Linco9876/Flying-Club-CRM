create schema auth;
create schema private;
create schema storage;
grant usage on schema auth, storage to authenticated;

create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
create function public.current_user_has_staff_role() returns boolean language sql stable as $$
  select auth.uid() = '00000000-0000-0000-0000-000000000003'::uuid;
$$;
create function public.current_user_has_full_portal_access() returns boolean language sql stable as $$
  select auth.uid() is not null;
$$;
create function public.staff_session_has_required_assurance() returns boolean language sql stable as $$
  select current_setting('request.jwt.claim.aal', true) = 'aal2';
$$;
create function storage.foldername(path text) returns text[] language sql immutable as $$
  select (string_to_array(path, '/'))[1:cardinality(string_to_array(path, '/')) - 1];
$$;
create function storage.allow_any_operation(expected text[]) returns boolean language sql stable as $$
  select coalesce(current_setting('storage.operation', true) = any(expected), false);
$$;

create table public.student_documents (
  student_id uuid not null,
  storage_path text primary key,
  uploaded_by uuid not null,
  display_name text not null,
  updated_at timestamptz default now()
);
create table storage.objects (
  bucket_id text not null,
  name text primary key,
  owner_id text not null
);
grant select, insert, update, delete on public.student_documents, storage.objects to authenticated;
alter table public.student_documents enable row level security;
alter table storage.objects enable row level security;
create policy "Full students and staff can create student documents" on public.student_documents for insert to authenticated with check (true);
create policy "Full students and staff can read student documents" on public.student_documents for select to authenticated using (true);
create policy "Full students and staff can update student documents" on public.student_documents for update to authenticated using (true);
create policy "Full students and staff can delete student documents" on public.student_documents for delete to authenticated using (true);
create policy "Full students and staff can read student document files" on storage.objects for select to authenticated using (true);
create policy "Full students and staff can delete student document files" on storage.objects for delete to authenticated using (true);
create policy "Full students and staff can upload student document files" on storage.objects for insert to authenticated
  with check (bucket_id = 'student-documents' and (storage.foldername(name))[1] = auth.uid()::text);

insert into public.student_documents (student_id, storage_path, uploaded_by, display_name) values
  ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001/legacy.pdf', '00000000-0000-0000-0000-000000000001', 'Legacy'),
  ('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000002/other.pdf', '00000000-0000-0000-0000-000000000003', 'Another pilot');
insert into storage.objects values
  ('student-documents', '00000000-0000-0000-0000-000000000001/legacy.pdf', '00000000-0000-0000-0000-000000000001'),
  ('student-documents', '00000000-0000-0000-0000-000000000002/other.pdf', '00000000-0000-0000-0000-000000000003'),
  ('student-documents', '00000000-0000-0000-0000-000000000001/unlinked-staff.pdf', '00000000-0000-0000-0000-000000000003');

\ir ../../supabase/migrations/20261204120000_pilot_file_document_privacy.sql

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
set storage.operation = 'storage.object.sign';

do $$
declare
  member uuid := auth.uid();
  folder text := member::text || '/';
begin
  if exists (select 1 from public.student_documents) or exists (select 1 from storage.objects) then
    raise exception 'An existing document or an unlinked file can be read by its pilot';
  end if;

  insert into storage.objects values
    ('student-documents', folder || 'shared.pdf', member::text),
    ('student-documents', folder || 'private.pdf', member::text),
    ('student-documents', folder || 'unused.pdf', member::text);
  insert into public.student_documents (student_id, storage_path, uploaded_by, display_name)
    values (member, folder || 'shared.pdf', member, 'Shared');
  insert into public.student_documents (student_id, storage_path, uploaded_by, display_name, staff_only)
    values (member, folder || 'private.pdf', member, 'Staff only', true);

  if (select array_agg(display_name) from public.student_documents) is distinct from array['Shared']
     or (select array_agg(name) from storage.objects) is distinct from array[folder || 'shared.pdf'] then
    raise exception 'Only the unchecked upload should be visible to this pilot';
  end if;

  begin
    insert into public.student_documents values (member, folder || 'unlinked-staff.pdf', member, 'Invalid attachment');
    raise exception 'A pilot can attach a file uploaded by staff';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.student_documents set storage_path = folder || 'some-other-file.pdf' where display_name = 'Shared';
    raise exception 'A pilot can substitute the path of a shared file';
  exception when insufficient_privilege then null;
  end;
  update public.student_documents set staff_only = false where storage_path = folder || 'private.pdf';
  if found then raise exception 'The pilot can share a staff-only document'; end if;

  perform set_config('storage.operation', 'storage.object.delete_many', false);
  delete from storage.objects where name = folder || 'private.pdf';
  if found then raise exception 'The pilot can delete a staff-only file from Storage'; end if;
  delete from storage.objects where name = folder || 'unused.pdf';
  if not found then raise exception 'The pilot cannot clean up an unlinked upload'; end if;
  delete from public.student_documents where storage_path = folder || 'shared.pdf';
  if not found then raise exception 'The pilot cannot remove their shared document'; end if;
  delete from storage.objects where name = folder || 'shared.pdf';
  if not found then raise exception 'The pilot cannot remove the unlinked Storage object'; end if;
end;
$$;

set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
set request.jwt.claim.aal = 'aal2';
set storage.operation = 'storage.object.sign';
do $$
begin
  if (select count(*) from public.student_documents) <> 3
     or (select count(*) from storage.objects where name like '%/legacy.pdf' or name like '%/private.pdf') <> 2 then
    raise exception 'Staff lose access to existing or checked documents';
  end if;
  update public.student_documents set staff_only = false where display_name = 'Legacy';
end;
$$;

set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
set request.jwt.claim.aal = 'aal1';
do $$
begin
  if (select array_agg(display_name) from public.student_documents) is distinct from array['Legacy']
     or (select array_agg(name) from storage.objects) is distinct from array['00000000-0000-0000-0000-000000000001/legacy.pdf'] then
    raise exception 'A staff sharing change does not give only the assigned pilot access';
  end if;
end;
$$;
reset role;
