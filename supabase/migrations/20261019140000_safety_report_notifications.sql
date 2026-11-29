-- Notification text can appear on lock screens. Never carry reporter identity.
create function private.redact_safety_notification() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if new.type like 'safety%' or new.metadata->>'route' like '/safety%'
    or new.metadata->>'notification_kind' like 'safety%' then
   new.title := 'Safety report update';
   new.message := 'A safety report is available for you to review in the portal.';
   new.metadata := jsonb_build_object('route','/safety');
   new.booking_id := null;
 end if;
 return new;
end $$;
revoke all on function private.redact_safety_notification() from public,anon,authenticated,service_role;
create trigger b_redact_safety_notification before insert or update on public.notifications
for each row execute function private.redact_safety_notification();
update public.notifications set title='Safety report update'
where type like 'safety%' or metadata->>'route' like '/safety%' or metadata->>'notification_kind' like 'safety%';

create table public.safety_report_email_outbox (
 report_id uuid primary key references public.safety_reports(id) on delete cascade,
 delivery_id uuid not null default gen_random_uuid(),
 report_snapshot jsonb not null,
 created_at timestamptz not null default now(),
 claimed_at timestamptz,
 sent_at timestamptz,
 recipient_email text,
 attempts integer not null default 0,
 last_error text
);
alter table public.safety_report_email_outbox enable row level security;
revoke all on public.safety_report_email_outbox from public,anon,authenticated;
grant all on public.safety_report_email_outbox to service_role;
create function private.queue_safety_report_email() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 insert into public.safety_report_email_outbox(report_id,report_snapshot) values(new.id,to_jsonb(new));
 return new;
end $$;
revoke all on function private.queue_safety_report_email() from public,anon,authenticated,service_role;
create trigger queue_safety_report_email after insert on public.safety_reports
for each row execute function private.queue_safety_report_email();

create function private.dispatch_safety_report_emails() returns void
language plpgsql security definer set search_path=pg_catalog,public,vault,net as $$
declare secret text;
begin
 if not exists(select 1 from public.safety_report_email_outbox where sent_at is null and (claimed_at is null or claimed_at < now()-interval '5 minutes')) then return; end if;
 select decrypted_secret into secret from vault.decrypted_secrets where name='notification_push_worker_secret' limit 1;
 if nullif(secret,'') is null then return; end if;
 perform net.http_post(url:='https://kcfjnpngnouyvcuvfleu.supabase.co/functions/v1/send-safety-report-email',
 headers:=jsonb_build_object('Content-Type','application/json','X-Push-Worker-Secret',secret), body:='{}'::jsonb,timeout_milliseconds:=30000);
end $$;
revoke all on function private.dispatch_safety_report_emails() from public,anon,authenticated,service_role;
select cron.schedule('safety-report-emails','* * * * *','select private.dispatch_safety_report_emails();');
