create table public.scholarship_email_resends (
 id uuid primary key references public.scholarship_email_messages(id),
 source_id uuid not null unique references public.scholarship_email_messages(id),
 root_id uuid not null references public.scholarship_email_messages(id),
 requested_by uuid not null references public.users(id), requested_by_name text not null,
 requested_at timestamptz not null default now(),
 status text not null default 'pending' check(status in ('pending','processing','sent','failed','cancelled')),
 attempts integer not null default 0, next_attempt_at timestamptz not null default now()
);
create unique index scholarship_resend_one_active on public.scholarship_email_resends(root_id) where status in ('pending','processing');
alter table public.scholarship_email_resends enable row level security;
revoke all on public.scholarship_email_resends from public,anon,authenticated;
grant all on public.scholarship_email_resends to service_role;

create function private.scholarship_resend_payload(mid uuid) returns jsonb language plpgsql stable set search_path=public,pg_temp as $$
declare root uuid; result jsonb;
begin
 select coalesce((select root_id from scholarship_email_resends where id=mid),mid) into root;
 select jsonb_build_object('type','stage','payload',v.payload) into result
 from scholarship_stage_emails e join private.scholarship_due_stage_emails v using(application_id,stage,kind) where e.id=root;
 if result is not null then return result; end if;
 select jsonb_build_object('type','interview','payload',d.payload) into result
 from scholarship_email_deliveries d join scholarship_registrations r on r.id=d.registration_id join scholarship_slots s on s.id=r.slot_id
 where d.id=root and d.payload->>'email'=r.email and (d.payload->>'start_time')::timestamptz=s.start_time
 and r.status=case when d.payload->>'kind'='cancelled' then 'cancelled' else 'confirmed' end
 and (d.payload->>'kind'='cancelled' or s.start_time>now());
 return result;
end $$;
create function private.scholarship_resend_reason(mid uuid) returns text language plpgsql stable set search_path=public,pg_temp as $$
declare m scholarship_email_messages; failure timestamptz; delivered timestamptz;
begin
 select * into m from scholarship_email_messages where id=mid;
 if not found then return 'Email not found.'; end if;
 if m.kind='Sign-in code' then return 'Candidates must request a fresh sign-in code from their progress portal.'; end if;
 if exists(select 1 from scholarship_email_resends where source_id=mid) then return 'A resend already exists. Open its history to see the outcome.'; end if;
 if exists(select 1 from scholarship_email_events where message_id=mid and event in ('spam','unsubscribed')) then return 'This recipient reported spam or unsubscribed. Contact them before sending again.'; end if;
 select max(occurred_at) filter(where event in ('hardBounce','softBounce','bounce','blocked','invalid','error')),max(occurred_at) filter(where event='delivered') into failure,delivered from scholarship_email_events where message_id=mid;
 if m.status not in ('failed','sent') or (m.status<>'failed' and (failure is null or (delivered is not null and delivered>=failure))) then return 'Only failed messages can be resent.'; end if;
 if private.scholarship_resend_payload(mid) is null then return 'This email is no longer current, or the candidate has completed the step.'; end if;
 return null;
end $$;
revoke all on function private.scholarship_resend_payload(uuid),private.scholarship_resend_reason(uuid) from public,anon,authenticated;

create function public.scholarship_email_resend(action text,p jsonb,actor uuid default null) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare m scholarship_email_messages; r scholarship_email_resends; reason text; actor_name text; root uuid; result jsonb; request_id uuid:=(p->>'request_id')::uuid;
begin
 if action='options' then
   return (select coalesce(jsonb_agg(jsonb_build_object('id',msg.id,'resend_reason',private.scholarship_resend_reason(msg.id),'resend_of',rel.source_id,'resent_by',rel.requested_by_name)),'[]') from scholarship_email_messages msg left join scholarship_email_resends rel on rel.id=msg.id where msg.year=(p->>'year')::integer and msg.id in (select value::uuid from jsonb_array_elements_text(p->'ids')));
 elsif action='request' then
   select name into actor_name from users u where u.id=actor and u.is_active and (u.role='admin' or exists(select 1 from user_roles ur where ur.user_id=u.id and ur.role='admin'));
   if actor_name is null then raise exception 'An active administrator is required.'; end if;
   if request_id is null then raise exception 'A resend request identifier is required.'; end if;
   select * into m from scholarship_email_messages where id=(p->>'id')::uuid and year=(p->>'year')::integer for update;
   if not found then raise exception 'Email not found in this year.'; end if;
   select * into r from scholarship_email_resends where source_id=m.id;
   if found then return jsonb_build_object('id',r.id,'already_requested',true); end if;
   reason:=private.scholarship_resend_reason(m.id);
   if reason is not null then raise exception '%',reason; end if;
   root:=coalesce((select root_id from scholarship_email_resends where id=m.id),m.id);
   insert into scholarship_email_messages(id,year,email,name,kind,subject,status,tracking_tag) values(request_id,m.year,m.email,m.name,m.kind,m.subject,'pending',true);
   insert into scholarship_email_resends(id,source_id,root_id,requested_by,requested_by_name) values(request_id,m.id,root,actor,actor_name);
   insert into scholarship_email_events(event_key,message_id,event,occurred_at,reason) values
     ('resend-request:'||request_id,m.id,'resend_requested',now(),'Resend requested by '||actor_name||'. New message '||request_id),
     ('resend-origin:'||request_id,request_id,'resend_requested',now(),'Resend of message '||m.id||' requested by '||actor_name);
   perform public.invoke_scholarship_email_worker();
   return jsonb_build_object('id',request_id,'already_requested',false);
 elsif action='claim' then
   with expired as (update scholarship_email_resends set status='failed' where status in ('pending','processing') and attempts>=8 and next_attempt_at<=now() returning id)
   update scholarship_email_messages set status='failed',last_error='Resend retries exhausted.' where id in (select id from expired);
   with due as (select id from scholarship_email_resends where status in ('pending','processing') and attempts<8 and next_attempt_at<=now() order by requested_at for update skip locked limit 10),
   claimed as (update scholarship_email_resends q set status='processing',attempts=q.attempts+1,next_attempt_at=now()+interval '5 minutes' from due where q.id=due.id returning q.id,q.attempts)
   select coalesce(jsonb_agg(to_jsonb(c)),'[]') into result from claimed c;
   return result;
 elsif action='validate' then
   select * into r from scholarship_email_resends where id=(p->>'id')::uuid and status='processing' and attempts=(p->>'attempt')::integer and next_attempt_at>now() for update;
   if not found then return null; end if;
   result:=private.scholarship_resend_payload(r.root_id);
   if result is null or exists(select 1 from scholarship_email_events where message_id=r.source_id and event='delivered' and occurred_at>=r.requested_at) or exists(select 1 from scholarship_email_events where message_id in (r.source_id,r.root_id,r.id) and event in ('spam','unsubscribed')) then
     update scholarship_email_resends set status='cancelled' where id=r.id;
     update scholarship_email_messages set status='cancelled',last_error='Resend stopped because the email is no longer applicable.' where id=r.id;
     insert into scholarship_email_events values('resend-cancel:'||r.id,r.id,'resend_cancelled',now(),null,'The original email is no longer applicable.') on conflict do nothing;
     return null;
   end if;
   update scholarship_email_messages set status='processing' where id=r.id;
   return result;
 elsif action in ('sent','failed') then
   select * into r from scholarship_email_resends where id=(p->>'id')::uuid and status='processing' and attempts=(p->>'attempt')::integer for update;
   if not found then return null; end if;
   update scholarship_email_resends set status=case when action='sent' then 'sent' when attempts>=8 then 'failed' else 'pending' end,next_attempt_at=now()+least(60,power(2,attempts))*interval '1 minute' where id=r.id;
   update scholarship_email_messages set status=case when action='sent' then 'sent' when r.attempts>=8 then 'failed' else 'pending' end,accepted_at=case when action='sent' then now() else accepted_at end,last_error=case when action='failed' then 'Resend delivery failed. Automatic retries will continue while this email is applicable.' end where id=r.id;
   insert into scholarship_email_events values('resend-'||action||':'||r.id||':'||r.attempts,r.id,case when action='sent' then 'resend_sent' else 'resend_attempt_failed' end,now(),null,case when action='sent' then 'Resend accepted by the email provider.' else 'Resend attempt failed.' end) on conflict do nothing;
   return jsonb_build_object('ok',true);
 end if;
 raise exception 'Unknown resend action.';
end $$;
revoke all on function public.scholarship_email_resend(text,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.scholarship_email_resend(text,jsonb,uuid) to service_role;
insert into private.function_permission_manifest(signature,function_name,classification,allowed_roles,security_definer,fixed_search_path,rationale,reviewed_at)
values('public.scholarship_email_resend(action text, p jsonb, actor uuid)','scholarship_email_resend','service_worker',array['service_role'],true,true,'MFA-admin resend requests and service-only email worker with immutable attempt history.',current_date);
