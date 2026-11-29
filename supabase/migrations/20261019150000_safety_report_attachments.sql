create function public.can_access_safety_report_files(p_report_id uuid) returns boolean
language sql stable security definer set search_path=pg_catalog,public,auth as $$
 select public.current_user_has_full_portal_access() and public.staff_session_has_required_assurance()
 and exists(select 1 from public.safety_reports r where r.id=p_report_id
 and (r.reporter_id=auth.uid() or public.current_user_has_staff_role()));
$$;
revoke all on function public.can_access_safety_report_files(uuid) from public,anon;
grant execute on function public.can_access_safety_report_files(uuid) to authenticated,service_role;
create table public.safety_report_attachments (
 id uuid primary key default gen_random_uuid(),
 report_id uuid not null references public.safety_reports(id) on delete restrict,
 kind text not null check(kind in ('written_report','photo')),
 filename text not null,
 storage_path text not null unique,
 content_type text not null,
 size_bytes bigint not null check(size_bytes>0 and size_bytes<=20971520),
 created_at timestamptz not null default now(),
 check(storage_path=report_id::text||'/'||id::text)
);
alter table public.safety_report_attachments enable row level security;
revoke all on public.safety_report_attachments from public,anon,authenticated;
grant select,insert on public.safety_report_attachments to authenticated;
grant all on public.safety_report_attachments to service_role;
create policy "Report author and staff read attachments" on public.safety_report_attachments for select to authenticated
 using(public.can_access_safety_report_files(report_id));
create policy "Report author and staff add attachments" on public.safety_report_attachments for insert to authenticated
 with check(public.can_access_safety_report_files(report_id)
 and exists(select 1 from storage.objects where bucket_id='safety-report-files' and name=storage_path));
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('safety-report-files','safety-report-files',false,20971520,array['application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document','image/jpeg','image/png','image/webp']);
create policy "Read private safety report files" on storage.objects for select to authenticated
using(bucket_id='safety-report-files' and public.can_access_safety_report_files(case when split_part(name,'/',1) ~ '^[0-9a-f-]{36}$' then split_part(name,'/',1)::uuid else null end));
create policy "Upload private safety report files" on storage.objects for insert to authenticated
with check(bucket_id='safety-report-files' and public.can_access_safety_report_files(case when split_part(name,'/',1) ~ '^[0-9a-f-]{36}$' then split_part(name,'/',1)::uuid else null end));
-- Only incomplete uploads can be cleaned up. Attached evidence remains immutable.
create policy "Clean incomplete safety report uploads" on storage.objects for delete to authenticated
using(bucket_id='safety-report-files' and public.can_access_safety_report_files(case when split_part(name,'/',1) ~ '^[0-9a-f-]{36}$' then split_part(name,'/',1)::uuid else null end)
and not exists(select 1 from public.safety_report_attachments a where a.storage_path=name));
create function private.audit_safety_report_attachment() returns trigger language plpgsql security definer set search_path=pg_catalog,public,auth as $$
begin
 insert into public.safety_report_history(report_id,action,changed_by,changed_by_name,new_values)
 values(new.report_id,'updated',auth.uid(),coalesce((select name from public.users where id=auth.uid()),'System'),jsonb_build_object('attachment_added',to_jsonb(new)));
 return new;
end $$;
revoke all on function private.audit_safety_report_attachment() from public,anon,authenticated,service_role;
create trigger audit_safety_report_attachment after insert on public.safety_report_attachments for each row execute function private.audit_safety_report_attachment();
