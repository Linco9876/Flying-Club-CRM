-- Disposable integration test for profile-less uploads and existing document permissions.
\set ON_ERROR_STOP on
begin;
create schema auth;
create schema private;
create function auth.uid() returns uuid language sql stable as $$
  select current_setting('request.jwt.claim.sub', true)::uuid;
$$;
create table public.users (id uuid primary key, staff boolean default false);
create table public.students (
  id uuid primary key references public.users (id),
  licence_number text
);
create table public.student_documents (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students (id),
  uploaded_by uuid not null references public.users (id)
);

grant usage on schema auth to authenticated;
grant select on public.users, public.students to authenticated;
grant insert, select on public.student_documents to authenticated;
alter table public.students enable row level security;
alter table public.student_documents enable row level security;
create policy document_insert on public.student_documents for insert to authenticated
with check (
  uploaded_by = auth.uid()
  and (student_id = auth.uid() or exists (
    select 1 from public.users where id = auth.uid() and staff
  ))
);

insert into public.users (id, staff) values
  ('00000000-0000-0000-0000-000000000001', true),
  ('00000000-0000-0000-0000-000000000002', false),
  ('00000000-0000-0000-0000-000000000003', false),
  ('00000000-0000-0000-0000-000000000004', false),
  ('00000000-0000-0000-0000-000000000005', false);
insert into public.students values ('00000000-0000-0000-0000-000000000005', 'Existing');

\ir ../../supabase/migrations/20261203130000_ensure_student_profile_for_attachments.sql

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
insert into public.student_documents (student_id, uploaded_by) values
  ('00000000-0000-0000-0000-000000000002', auth.uid()),
  ('00000000-0000-0000-0000-000000000002', auth.uid()),
  ('00000000-0000-0000-0000-000000000005', auth.uid());

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', true);
insert into public.student_documents (student_id, uploaded_by)
values (auth.uid(), auth.uid());
do $$
begin
  begin
    insert into public.student_documents (student_id, uploaded_by)
    values ('00000000-0000-0000-0000-000000000004', auth.uid());
    raise exception 'Cross-member upload was accepted';
  exception when insufficient_privilege then
    null;
  end;
end;
$$;
reset role;

do $$
begin
  assert (select count(*) = 2 from public.student_documents
    where student_id = '00000000-0000-0000-0000-000000000002'),
    'Staff can upload for an existing user without a student row, including retries with distinct attachments';
  assert exists (select 1 from public.students
    where id = '00000000-0000-0000-0000-000000000003'),
    'Self-service upload can create its parent';
  assert not exists (select 1 from public.students
    where id = '00000000-0000-0000-0000-000000000004'),
    'Rejected upload must roll back its parent';
  assert (select licence_number = 'Existing' from public.students
    where id = '00000000-0000-0000-0000-000000000005'),
    'Uploads preserve existing profile fields';
  assert not has_function_privilege('authenticated', 'private.ensure_student_document_profile()', 'EXECUTE'),
    'Clients cannot invoke the trigger function directly';
end;
$$;
rollback;
