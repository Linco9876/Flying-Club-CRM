alter table public.scholarship_applications add column exam_saved_at timestamptz;

-- Each candidate receives at most one opening and one deadline email per stage.
create table public.scholarship_stage_emails (
 id uuid primary key default gen_random_uuid(),
 application_id uuid not null references public.scholarship_applications(id),
 stage text not null check(stage in ('reading','exam')),
 kind text not null check(kind in ('opening','deadline')),
 status text not null default 'pending' check(status in ('pending','processing','sent','failed')),
 attempts integer not null default 0,
 next_attempt_at timestamptz not null default now(),
 sent_at timestamptz, last_error text,
 unique(application_id,stage,kind)
);
alter table public.scholarship_stage_emails enable row level security;
revoke all on public.scholarship_stage_emails from public,anon,authenticated;
grant all on public.scholarship_stage_emails to service_role;

-- Always derive eligibility from real server time and current completion state.
-- Opening notices expire when the 24-hour reminder window begins.
create view private.scholarship_due_stage_emails as
select a.id application_id, s.stage, k.kind,
 jsonb_build_object('year',a.year,'name',a.form->>'name','email',a.email,
 'contact_email',r.contact_email,'stage',s.stage,'kind',k.kind,
 'opens_at',s.opens_at,'closes_at',s.closes_at) payload
from public.scholarship_applications a
join public.scholarship_programs p on p.year=a.year
join public.scholarship_rounds r on r.year=a.year
cross join lateral (values
 ('reading',p.study_at,p.study_at+interval '336 hours',a.study_completed_at),
 ('exam',p.study_at+interval '336 hours',p.study_at+interval '504 hours',a.exam_submitted)
) s(stage,opens_at,closes_at,completed_at)
cross join (values ('opening'),('deadline')) k(kind)
where p.published and r.state in ('open','closed') and a.submitted_at is not null
 and a.decision is null and p.outcomes_released is null and s.completed_at is null
 and now()>=s.opens_at and now()<s.closes_at
 and case when k.kind='opening' then now()<s.closes_at-interval '24 hours'
          else now()>=s.closes_at-interval '24 hours' end;
revoke all on private.scholarship_due_stage_emails from public,anon,authenticated;

create function public.scholarship_stage_email_worker(action text, delivery_id uuid default null, attempt integer default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb;
begin
 if action='claim' then
   insert into scholarship_stage_emails(application_id,stage,kind)
   select application_id,stage,kind from private.scholarship_due_stage_emails
   on conflict(application_id,stage,kind) do nothing;
   update scholarship_stage_emails set status='failed',last_error='Email delivery retries exhausted.'
   where status in ('pending','processing') and attempts>=8 and next_attempt_at<=now();
   with due as (
     select e.id from scholarship_stage_emails e
     join private.scholarship_due_stage_emails d using(application_id,stage,kind)
     where e.status in ('pending','processing') and e.next_attempt_at<=now() and e.attempts<8
     order by e.next_attempt_at,e.id for update of e skip locked limit 20
   ), claimed as (
     update scholarship_stage_emails e set status='processing',attempts=e.attempts+1,next_attempt_at=now()+interval '10 minutes'
     from due where e.id=due.id returning e.id,e.attempts
   ) select coalesce(jsonb_agg(to_jsonb(c)),'[]') into result from claimed c;
   return result;
 elsif action='validate' then
   select d.payload into result from scholarship_stage_emails e
   join private.scholarship_due_stage_emails d using(application_id,stage,kind)
   where e.id=delivery_id and e.status='processing' and e.attempts=attempt and e.next_attempt_at>now();
   return result;
 elsif action in ('sent','failed') then
   update scholarship_stage_emails set
     status=case when action='sent' then 'sent' when attempts>=8 then 'failed' else 'pending' end,
     sent_at=case when action='sent' then now() end,
     last_error=case when action='failed' then 'Email provider delivery failed. Automatic retries enabled until the stage closes.' end,
     next_attempt_at=now()+least(60,power(2,attempts)) * interval '1 minute'
   where id=delivery_id and status='processing' and attempts=attempt;
   return jsonb_build_object('ok',found);
 end if;
 raise exception 'Unknown email worker action';
end $$;
revoke all on function public.scholarship_stage_email_worker(text,uuid,integer) from public,anon,authenticated;
grant execute on function public.scholarship_stage_email_worker(text,uuid,integer) to service_role;
insert into private.function_permission_manifest(signature,function_name,classification,allowed_roles,security_definer,fixed_search_path,rationale,reviewed_at)
values ('public.scholarship_stage_email_worker(action text, delivery_id uuid, attempt integer)','scholarship_stage_email_worker','service_worker',array['service_role'],true,true,'Service-only scholarship stage notifications with completion checks, leases and deduplication.',current_date);

CREATE OR REPLACE FUNCTION public.scholarship_journey(action text, p jsonb, verified_email text, actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare yr integer := (p->>'year')::integer; rnd public.scholarship_rounds; cfg public.scholarship_programs;
 a public.scholarship_applications; reg public.scholarship_registrations; slot public.scholarship_slots;
 code public.scholarship_access_codes; mail text:=lower(btrim(verified_email)); ts timestamptz:=clock_timestamp();
 exam_start timestamptz; exam_end timestamptz; within_exam boolean; reading boolean; booking boolean;
 panel_visible boolean; editable boolean; info jsonb; result jsonb; fields jsonb; bank jsonb; q jsonb; answer jsonb;
 idx integer; points integer:=0; person uuid; member_email text; reviewer_ids uuid[]:='{}'; evt jsonb:='{}';
 scenario text:=coalesce(p->>'scenario','applied'); booking_opens timestamptz; booking_closes timestamptz; example boolean:=false;
begin
 if yr is null then select year into yr from public.scholarship_rounds order by (state='open') desc,year desc limit 1; end if;
 select * into strict rnd from public.scholarship_rounds where year=yr;
 select * into strict cfg from public.scholarship_programs where year=yr for share;
 if action='clock-preview' then
   if actor is null then raise exception 'Administrator sign-in is required.'; end if;
   ts:=coalesce((p->>'preview_at')::timestamptz,ts);
   example:=cfg.study_at is null and coalesce((p->>'use_example')::boolean,false);
   if example then
     cfg.study_at:=make_timestamptz(yr,3,1,9,0,0,'Australia/Sydney');
     cfg.booking_at:=cfg.study_at+interval '504 hours';
     cfg.panel_release:=cfg.booking_at+interval '14 days';
   end if;
   if coalesce((p->>'simulate_open')::boolean,false) then rnd.state:='open'; cfg.published:=true; end if;
 end if;
 booking_opens:=greatest(cfg.booking_at,rnd.booking_from::timestamp at time zone 'Australia/Sydney');
 booking_closes:=(rnd.booking_until+1)::timestamp at time zone 'Australia/Sydney';
 exam_start:=cfg.study_at+interval '336 hours'; exam_end:=cfg.study_at+interval '504 hours';
 reading:=cfg.published and ts>=cfg.study_at and ts<exam_start;
 within_exam:=cfg.published and ts>=exam_start and ts<exam_end;
 editable:=cfg.published and rnd.state='open' and ts<cfg.study_at;
 info:=jsonb_build_object('year',yr,'state',rnd.state,'contact',rnd.contact_email,'published',cfg.published,
 'study_at',cfg.study_at,'exam_at',exam_start,'exam_end',exam_end,'booking_at',booking_opens,'booking_closes',booking_closes,'application_opens',cfg.applications_opened_at,'preview_example',example,'panel_release',cfg.panel_release,'applications_open',editable,'outcomes_released',cfg.outcomes_released,'server_now',ts);
 if action='journey-info' then return info; end if;
 if action='code-issue' then
   mail:=lower(btrim(p->>'email'));
   if coalesce(mail,'') !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' or length(mail)>254 then raise exception 'Enter a valid email.'; end if;
   perform pg_advisory_xact_lock(hashtextextended('sch-ip:'||(p->>'ip_hash'),0));
   perform pg_advisory_xact_lock(hashtextextended('sch-mail:'||mail,0));
   delete from public.scholarship_access_codes where created_at<ts-interval '1 day';
   if (select count(*) from public.scholarship_access_codes where ip_hash=p->>'ip_hash' and created_at>ts-interval '1 hour')>=40
     or (select count(*) from public.scholarship_access_codes where email=mail and created_at>ts-interval '1 hour')>=5 then raise exception 'Too many code requests. Please try again later.'; end if;
   if exists(select 1 from public.scholarship_access_codes where email=mail and created_at>ts-interval '45 seconds') then raise exception 'Please wait a minute before requesting another code.'; end if;
   insert into public.scholarship_access_codes(id,year,email,ip_hash,digest) values((p->>'id')::uuid,yr,mail,p->>'ip_hash',p->>'digest');
   return jsonb_build_object('send',editable or exists(select 1 from public.scholarship_applications where year=yr and email=mail));
 elsif action='code-verify' then
   select * into code from public.scholarship_access_codes where id=(p->>'id')::uuid and year=yr for update;
   if not found or code.used or code.attempts>=5 or ts>=code.created_at+interval '10 minutes' then return 'null'; end if;
   update public.scholarship_access_codes set attempts=attempts+1,used=(digest=p->>'digest') where id=code.id;
   if code.digest=p->>'digest' then return to_jsonb(code.email); end if;
   return 'null';
 end if;

 if action in ('program-admin','program-save') then
   if action='program-save' then
     if rnd.state='archived' or (cfg.published and ts>=cfg.study_at) then raise exception 'This published cohort has started. Its schedule and assessment are locked.'; end if;
     bank:=coalesce(p->'questions','[]'::jsonb);
     if jsonb_typeof(bank)<>'array' or jsonb_array_length(bank)>100 then raise exception 'Use up to 100 multiple-choice questions.'; end if;
     for q in select value from jsonb_array_elements(bank) loop
       if nullif(btrim(q->>'prompt'),'') is null or jsonb_typeof(q->'options') is distinct from 'array' or jsonb_array_length(q->'options') not between 2 and 8
         or exists(select 1 from jsonb_array_elements_text(q->'options') opt where nullif(btrim(opt),'') is null)
         or (q->>'correct' is not null and (q->>'correct')::integer not between 0 and jsonb_array_length(q->'options')-1) then raise exception 'Check each question and its answer choices.'; end if;
     end loop;
     if (p->>'published')::boolean and (nullif(p->>'study_at','') is null or (p->>'study_at')::timestamptz<=ts or nullif(p->>'booking_at','') is null or nullif(p->>'panel_release','') is null or jsonb_array_length(bank)=0 or exists(select 1 from jsonb_array_elements(bank) item where item->>'correct' is null)
       or not exists(select 1 from storage.objects where bucket_id='scholarship-study' and name=p->>'material_path')) then raise exception 'Review the PDF, mark every correct answer and set the cohort dates before publishing.'; end if;
     update public.scholarship_programs set published=coalesce((p->>'published')::boolean,false),study_at=nullif(p->>'study_at','')::timestamptz,
       booking_at=nullif(p->>'booking_at','')::timestamptz,panel_release=nullif(p->>'panel_release','')::timestamptz,
       material_path=nullif(p->>'material_path',''),material_name=p->>'material_name',questions=bank where year=yr returning * into cfg;
   end if;
   return jsonb_build_object('config',cfg,'apps',coalesce((select jsonb_agg(to_jsonb(x)||jsonb_build_object('panel_members',coalesce((select jsonb_agg(jsonb_build_object('name',u.name,'email',u.email,'score',m.score,'notes',m.notes)) from public.scholarship_panel_members m join public.users u on u.id=m.member_id where m.application_id=x.id),'[]'::jsonb)) order by x.exam_score desc nulls last,x.submitted_at) from public.scholarship_applications x where x.year=yr and (x.submitted_at is not null or x.legacy)),'[]'::jsonb));
 end if;
 if action='release-outcomes' then
   if rnd.state='archived' or cfg.panel_release is null or ts<cfg.panel_release then raise exception 'Wait for the panel stage before releasing outcomes.'; end if;
   if not exists(select 1 from public.scholarship_applications where year=yr and decision is not null) or exists(select 1 from public.scholarship_applications where year=yr and (submitted_at is not null or legacy) and decision is null) then raise exception 'Record an outcome for every candidate before releasing the cohort results.'; end if;
   update public.scholarship_programs set outcomes_released=coalesce(outcomes_released,ts) where year=yr;
   return '{"ok":true}';
 end if;
 if action='panel-list' then
   return coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'year',x.year,'form',x.form,'exam_score',x.exam_score,'trial_score',x.trial_score,'trial_notes',x.trial_notes,'panel_at',x.panel_at,'location',x.panel_location,'score',m.score,'notes',m.notes,'archived',z.state='archived') order by x.panel_at)
     from public.scholarship_panel_members m join public.scholarship_applications x on x.id=m.application_id join public.scholarship_rounds z on z.year=x.year where m.member_id=actor),'[]'::jsonb);
 end if;
 if action in ('trial-assess','panel-invite','decision','panel-review') then
   if rnd.state='archived' or cfg.outcomes_released is not null then raise exception 'This round is archived or its outcomes have been released.'; end if;
   select * into strict a from public.scholarship_applications where id=(p->>'id')::uuid and year=yr for update;
   if action='trial-assess' then
     if not exists(select 1 from public.scholarship_registrations r join public.scholarship_slots s on s.id=r.slot_id where r.round_year=yr and r.email=a.email and r.status='confirmed' and s.start_time+interval '105 minutes'<=ts) then raise exception 'A completed interview booking is required.'; end if;
     if nullif(btrim(p->>'notes'),'') is null or p->>'score' is null then raise exception 'Enter the assessment and score.'; end if;
     update public.scholarship_applications set trial_score=(p->>'score')::integer,trial_notes=p->>'notes',trial_reviewed=ts where id=a.id;
   elsif action='panel-invite' then
     if a.trial_reviewed is null or a.decision is not null or cfg.panel_release is null then raise exception 'Assess the trial interview and set a panel release date before shortlisting.'; end if;
     if nullif(p->>'panel_at','') is null or (p->>'panel_at')::timestamptz<greatest(ts,cfg.panel_release) or nullif(btrim(p->>'location'),'') is null then raise exception 'Enter a future panel time after shortlist release and a location.'; end if;
     for member_email in select distinct lower(btrim(value)) from jsonb_array_elements_text(p->'members') loop
       select id into person from public.users where lower(email)=member_email and is_active and portal_access_scope<>'guest_placeholder';
       if not found then raise exception 'A panel member does not have an active portal account.'; end if;
       reviewer_ids:=array_append(reviewer_ids,person);
     end loop;
     if cardinality(reviewer_ids)=0 then raise exception 'Assign at least one committee member.'; end if;
     if exists(select 1 from public.scholarship_panel_members where application_id=a.id and reviewed_at is not null and not(member_id=any(reviewer_ids))) then raise exception 'A member with an assessment must stay on the panel.'; end if;
     delete from public.scholarship_panel_members where application_id=a.id and not(member_id=any(reviewer_ids));
     insert into public.scholarship_panel_members(application_id,member_id) select a.id,unnest(reviewer_ids) on conflict do nothing;
     update public.scholarship_applications set panel_at=(p->>'panel_at')::timestamptz,panel_location=p->>'location' where id=a.id;
   elsif action='panel-review' then
     if ts<a.panel_at or a.decision is not null or p->>'score' is null or nullif(btrim(p->>'notes'),'') is null then raise exception 'Enter notes and a score after the panel interview starts.'; end if;
     update public.scholarship_panel_members set score=(p->>'score')::integer,notes=p->>'notes',reviewed_at=ts where application_id=a.id and member_id=actor;
     if not found then raise exception 'You are not assigned to this panel.'; end if;
   else
     if p->>'decision' not in ('awarded','unsuccessful') or p->>'decision' is null then raise exception 'Choose an outcome.'; end if;
     if p->>'decision'='awarded' and not exists(select 1 from public.scholarship_panel_members where application_id=a.id and reviewed_at is not null) then raise exception 'A panel assessment is required before recording an award.'; end if;
     update public.scholarship_applications set decision=p->>'decision',decision_at=ts where id=a.id;
   end if;
   insert into public.scholarship_journey_events(application_id,action,actor,details) values(a.id,action,actor,p-'year'-'id');
   return '{"ok":true}';
 end if;
 if action='clock-preview' then
   -- Do not load a real application or take any candidate action in the simulator.
   mail:='Preview candidate';
   if scenario not in ('new','applied','read','exam','booked','panel','outcome') then raise exception 'Invalid preview scenario'; end if;
   if scenario<>'new' then a.submitted_at:=least(ts,coalesce(cfg.study_at,ts))-interval '1 second'; a.form:='{"name":"Sample candidate"}'; end if;
   if scenario in ('read','exam','booked','panel','outcome') and ts>=cfg.study_at then a.study_completed_at:=cfg.study_at; end if;
   if scenario in ('exam','booked','panel','outcome') and ts>=exam_start then a.exam_submitted:=exam_start; a.exam_score:=80; end if;
   if scenario in ('booked','panel','outcome') and ts>=booking_opens then
     reg.id:='00000000-0000-4000-8000-000000000001'; reg.status:='confirmed'; slot.start_time:=booking_opens+interval '1 day';
   end if;
   if scenario in ('panel','outcome') then a.panel_at:=cfg.panel_release+interval '1 day'; a.panel_location:='Sample panel location'; end if;
   if scenario='outcome' and ts>=a.panel_at then cfg.outcomes_released:=a.panel_at; a.decision:='awarded'; end if;
 else
 if mail is null then raise exception 'Verify your email to continue.'; end if;
 perform pg_advisory_xact_lock(hashtextextended('candidate:'||yr||':'||mail,0));
 select * into a from public.scholarship_applications where year=yr and email=mail for update;
 select * into reg from public.scholarship_registrations where round_year=yr and email=mail order by (status='confirmed') desc,created_at desc limit 1;
 select * into slot from public.scholarship_slots where id=reg.slot_id;
 end if;
 if action in ('application-save','application-submit') then
   if not editable or a.submitted_at is not null or a.legacy is true then raise exception 'Applications are closed or this application has already been submitted.'; end if;
   fields:=jsonb_build_object('name',left(btrim(p->>'name'),200),'phone',left(btrim(p->>'phone'),50),'locality',left(btrim(p->>'locality'),200),'age',left(btrim(p->>'age'),3),'motivation',left(btrim(p->>'motivation'),5000),'goals',left(btrim(p->>'goals'),5000),'contribution',left(btrim(p->>'contribution'),5000));
   if action='application-submit' and (exists(select 1 from jsonb_each_text(fields) f where nullif(f.value,'') is null) or coalesce(fields->>'age','') !~ '^[0-9]{1,3}$' or length(fields->>'phone')<6 or length(fields->>'name')<2) then raise exception 'Complete all application fields before submitting.'; end if;
   insert into public.scholarship_applications(year,email,form,submitted_at) values(yr,mail,fields,case when action='application-submit' then ts end)
    on conflict(year,email) do update set form=excluded.form,submitted_at=excluded.submitted_at returning * into a;
 elsif action='reading-complete' then
   if a.submitted_at is null or not coalesce(reading,false) or rnd.state='archived' then raise exception 'The reading window is closed.'; end if;
   update public.scholarship_applications set study_completed_at=coalesce(study_completed_at,ts) where id=a.id returning * into a;
 elsif action in ('exam-save','exam-submit') then
   if rnd.state='archived' or not within_exam or a.submitted_at is null or a.exam_submitted is not null or a.decision is not null then raise exception 'This exam is unavailable or has already been submitted.'; end if;
   if p ? 'expected_saved_at' and (p->>'expected_saved_at')::timestamptz is distinct from a.exam_saved_at then raise exception 'Your answers were updated in another tab. Reload before continuing.'; end if;
   if jsonb_typeof(p->'answers') is distinct from 'array' or jsonb_array_length(p->'answers')<>jsonb_array_length(cfg.questions) then raise exception 'Check your exam answers.'; end if;
   for idx in 0..jsonb_array_length(cfg.questions)-1 loop
     q:=cfg.questions->idx; answer:=p->'answers'->idx;
     if answer='null'::jsonb and action='exam-save' then continue; end if;
     if jsonb_typeof(answer)<>'number' or (answer::text)::integer not between 0 and jsonb_array_length(q->'options')-1 then raise exception 'Answer every question before submitting.'; end if;
     if answer=q->'correct' then points:=points+1; end if;
   end loop;
   update public.scholarship_applications set answers=p->'answers',exam_saved_at=ts,exam_submitted=case when action='exam-submit' then ts end,
     exam_score=case when action='exam-submit' then round(100.0*points/jsonb_array_length(cfg.questions)) end where id=a.id returning * into a;
 end if;
 booking:=rnd.state='open' and cfg.published and ts>=booking_opens and (booking_closes is null or ts<booking_closes) and a.exam_submitted is not null and a.decision is null;
 panel_visible:=cfg.panel_release is not null and ts>=cfg.panel_release;
 if action='candidate-book' then
   if not coalesce(booking,false) then raise exception 'The trial flight booking step is not available.'; end if;
   perform set_config('bfc.verified_candidate_email',mail,true);
   return public.scholarship_action('book',jsonb_build_object('year',yr,'slot_id',p->>'slot_id','request_id',p->>'request_id','name',a.form->>'name','phone',a.form->>'phone','email',mail));
 end if;
 if action in ('application-submit','exam-submit') then insert into public.scholarship_journey_events(application_id,action) values(a.id,action); end if;
 return info||jsonb_build_object('email',mail,'form',a.form,'submitted_at',a.submitted_at,'legacy',a.legacy,
   'readable',coalesce(reading and a.submitted_at is not null and rnd.state<>'archived',false),
   'questions',case when within_exam and a.submitted_at is not null and a.exam_submitted is null and rnd.state<>'archived' then (select jsonb_agg(jsonb_build_object('prompt',item->'prompt','options',item->'options') order by ord) from jsonb_array_elements(cfg.questions) with ordinality v(item,ord)) end,
   'answers',case when within_exam then a.answers end,'exam_saved_at',a.exam_saved_at,'exam_submitted',a.exam_submitted,'exam_score',case when ts>=exam_end then a.exam_score end,
   'study_completed_at',a.study_completed_at,'trial_reviewed',a.trial_reviewed,'reservation',case when reg.id is not null then jsonb_build_object('start_time',slot.start_time,'status',reg.status) end,
   'slots',case when booking and reg.status is distinct from 'confirmed' then case when action='clock-preview' then
     coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'start_time',s.start_time) order by s.start_time) from public.scholarship_slots s
       where s.round_year=yr and s.enabled and s.start_time>ts and not exists(select 1 from public.scholarship_registrations r where r.slot_id=s.id and r.status='confirmed')),'[]'::jsonb)
     else public.scholarship_action('public',jsonb_build_object('year',yr))->'slots' end end,
   'panel_at',case when panel_visible then a.panel_at end,'panel_location',case when panel_visible then a.panel_location end,
   'decision',case when cfg.outcomes_released is not null then a.decision end,'decision_at',case when cfg.outcomes_released is not null then cfg.outcomes_released end,
   'material',case when action='study-read' and reading and a.submitted_at is not null and rnd.state<>'archived' then cfg.material_path end);
end $function$;

-- Allow enough time for the existing itinerary queue and bounded stage-email batches.
do $worker$
begin
 execute replace(pg_get_functiondef('public.invoke_scholarship_email_worker()'::regprocedure),'timeout_milliseconds:=15000','timeout_milliseconds:=120000');
end $worker$;
