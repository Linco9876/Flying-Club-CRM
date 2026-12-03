-- Imported and provisioned accounts may have a user row before a pilot file.
-- Create the missing parent in the same transaction as an authorised upload.
create function private.ensure_student_document_profile()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  insert into public.students (id)
  select u.id
  from public.users u
  where u.id = new.student_id
    and not exists (select 1 from public.students s where s.id = u.id)
  on conflict (id) do nothing;

  return new;
end;
$$;

revoke all on function private.ensure_student_document_profile() from public, anon, authenticated, service_role;

-- The existing student_documents RLS policies still authorise the insert.
-- A rejected insert also rolls back the parent created by this trigger.
create trigger ensure_student_document_profile
before insert on public.student_documents
for each row execute function private.ensure_student_document_profile();
