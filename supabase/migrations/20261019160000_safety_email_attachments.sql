alter table public.safety_reports add column uploads_pending boolean not null default false;
alter table public.safety_report_email_outbox add column ready_at timestamptz default now();
create or replace function private.queue_safety_report_email() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 insert into public.safety_report_email_outbox(report_id,report_snapshot,ready_at)
 values(new.id,to_jsonb(new),case when new.uploads_pending then null else now() end);
 return new;
end $$;
create function public.safety_report_upload_delivery(p_report_id uuid,p_pending boolean) returns void
language plpgsql security definer set search_path=pg_catalog,public,auth as $$
begin
 if not public.can_access_safety_report_files(p_report_id) then raise exception 'Report attachment access required'; end if;
 perform 1 from public.safety_report_email_outbox where report_id=p_report_id for update;
 if exists(select 1 from public.safety_report_email_outbox where report_id=p_report_id and claimed_at>now()-interval '5 minutes' and sent_at is null) then raise exception 'Report email is being sent. Please retry shortly.'; end if;
 update public.safety_report_email_outbox set ready_at=case when p_pending then null else now() end,
 sent_at=null,claimed_at=null,delivery_id=gen_random_uuid()
 where report_id=p_report_id and (sent_at is null or exists(select 1 from public.safety_report_attachments a where a.report_id=p_report_id and a.created_at>safety_report_email_outbox.sent_at));
end $$;
revoke all on function public.safety_report_upload_delivery(uuid,boolean) from public,anon;
grant execute on function public.safety_report_upload_delivery(uuid,boolean) to authenticated,service_role;
