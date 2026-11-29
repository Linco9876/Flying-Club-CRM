create table public.scholarship_email_messages (
 id uuid primary key,
 year integer not null references public.scholarship_rounds(year),
 email text not null, name text not null default '', kind text not null, subject text not null,
 created_at timestamptz not null default now(), accepted_at timestamptz,
 status text not null, last_error text, provider_id text unique,
 tracking_tag boolean not null default false, history_checked_at timestamptz
);
create index scholarship_email_messages_year_date on public.scholarship_email_messages(year,created_at desc,id);
create table public.scholarship_email_events (
 event_key text primary key, message_id uuid not null references public.scholarship_email_messages(id),
 event text not null, occurred_at timestamptz not null, link text, reason text
);
create index scholarship_email_events_message_time on public.scholarship_email_events(message_id,occurred_at);
create table public.scholarship_email_sync (
 id integer primary key check(id=1), last_synced_at timestamptz, last_error text,
 lease_until timestamptz not null default '-infinity'
);
insert into public.scholarship_email_sync(id) values(1);
alter table public.scholarship_email_messages enable row level security;
alter table public.scholarship_email_events enable row level security;
alter table public.scholarship_email_sync enable row level security;
revoke all on public.scholarship_email_messages,public.scholarship_email_events,public.scholarship_email_sync from public,anon,authenticated;
grant all on public.scholarship_email_messages,public.scholarship_email_events,public.scholarship_email_sync to service_role;

create function private.track_scholarship_email() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare yr integer; addr text; person text; label text; title text;
begin
 if tg_table_name='scholarship_stage_emails' then
   select year,email,coalesce(form->>'name','') into yr,addr,person from scholarship_applications where id=new.application_id;
   label:=new.stage||' '||new.kind;
   title:='BFC Scholarship '||yr||' — '||case when new.stage='reading' then 'reading period' else 'exam' end||case when new.kind='opening' then ' now open' else ' closes soon' end;
 else
   select round_year into yr from scholarship_registrations where id=new.registration_id;
   addr:=new.payload->>'email';person:=coalesce(new.payload->>'name','');label:='Interview '||(new.payload->>'kind');
   title:='Bendigo Flying Club Scholarship'||case when new.payload->>'year' is not null then ' '||(new.payload->>'year') else '' end||' — interview '||(new.payload->>'kind');
 end if;
 insert into scholarship_email_messages(id,year,email,name,kind,subject,status,accepted_at,last_error)
 values(new.id,yr,addr,person,label,title,new.status,new.sent_at,new.last_error)
 on conflict(id) do update set status=excluded.status,accepted_at=coalesce(excluded.accepted_at,scholarship_email_messages.accepted_at),last_error=excluded.last_error;
 return new;
end $$;
revoke all on function private.track_scholarship_email() from public,anon,authenticated;
create trigger track_scholarship_itinerary_email after insert or update on public.scholarship_email_deliveries for each row execute function private.track_scholarship_email();
create trigger track_scholarship_stage_email after insert or update on public.scholarship_stage_emails for each row execute function private.track_scholarship_email();
-- Historical messages have no invented delivery/open/click status.
insert into scholarship_email_messages(id,year,email,name,kind,subject,created_at,accepted_at,status,last_error)
select d.id,r.round_year,d.payload->>'email',coalesce(d.payload->>'name',''),'Interview '||(d.payload->>'kind'),
 'Bendigo Flying Club Scholarship'||case when d.payload->>'year' is not null then ' '||(d.payload->>'year') else '' end||' — interview '||(d.payload->>'kind'),
 d.created_at,d.sent_at,d.status,d.last_error from scholarship_email_deliveries d join scholarship_registrations r on r.id=d.registration_id;
insert into scholarship_email_messages(id,year,email,name,kind,subject,accepted_at,status,last_error)
select d.id,a.year,a.email,coalesce(a.form->>'name',''),d.stage||' '||d.kind,
 'BFC Scholarship '||a.year||' — '||case when d.stage='reading' then 'reading period' else 'exam' end||case when d.kind='opening' then ' now open' else ' closes soon' end,
 d.sent_at,d.status,d.last_error from scholarship_stage_emails d join scholarship_applications a on a.id=d.application_id;

create view public.scholarship_email_activity as
select m.*,e.delivered_at,e.opened_at,e.last_opened_at,e.clicked_at,e.last_clicked_at,
 coalesce(e.opens,0) opens,coalesce(e.clicks,0) clicks,e.failure_at
from scholarship_email_messages m left join lateral (
 select min(occurred_at) filter(where event='delivered') delivered_at,
 min(occurred_at) filter(where event in ('opened','uniqueOpened')) opened_at,
 max(occurred_at) filter(where event in ('opened','uniqueOpened')) last_opened_at,
 min(occurred_at) filter(where event='click') clicked_at,
 max(occurred_at) filter(where event='click') last_clicked_at,
 count(*) filter(where event='opened') opens,count(*) filter(where event='click') clicks,
 max(occurred_at) filter(where event in ('hardBounce','softBounce','bounce','blocked','invalid','error','spam')) failure_at
 from scholarship_email_events where message_id=m.id
) e on true;
revoke all on public.scholarship_email_activity from public,anon,authenticated;
grant select on public.scholarship_email_activity to service_role;
