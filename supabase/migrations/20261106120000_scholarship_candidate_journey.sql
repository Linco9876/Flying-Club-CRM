create table public.scholarship_programs (
 year integer primary key references public.scholarship_rounds(year), published boolean not null default false,
 study_at timestamptz, booking_at timestamptz, panel_release timestamptz,
 outcomes_released timestamptz, material_path text, material_name text, questions jsonb not null default '[]',
 check(jsonb_typeof(questions)='array'),
 check(booking_at >= study_at + interval '504 hours'), check(panel_release >= booking_at)
);
insert into public.scholarship_programs(year) select year from public.scholarship_rounds;
create table public.scholarship_applications (
 id uuid primary key default gen_random_uuid(), year integer not null references public.scholarship_rounds(year),
 email text not null, form jsonb not null default '{}', submitted_at timestamptz, legacy boolean not null default false,
 answers jsonb not null default '[]', exam_submitted timestamptz, exam_score integer,
 trial_score integer check(trial_score between 0 and 100), trial_notes text, trial_reviewed timestamptz,
 panel_at timestamptz, panel_location text, decision text check(decision in ('awarded','unsuccessful')),
 decision_at timestamptz, unique(year,email)
);
insert into public.scholarship_applications(year,email,legacy,form)
 select distinct on(round_year,email) round_year,email,true,jsonb_build_object('name',name,'phone',phone)
 from public.scholarship_registrations order by round_year,email,(status='confirmed') desc,created_at desc;
create table public.scholarship_panel_members (
 application_id uuid references public.scholarship_applications(id), member_id uuid references public.users(id),
 score integer check(score between 0 and 100), notes text, reviewed_at timestamptz,
 primary key(application_id,member_id)
);
create table public.scholarship_journey_events (
 id uuid primary key default gen_random_uuid(),application_id uuid references public.scholarship_applications(id),
 action text not null,actor uuid,at timestamptz not null default now(),details jsonb not null default '{}'
);
create table public.scholarship_access_codes (
 id uuid primary key,year integer references public.scholarship_rounds(year),email text not null,ip_hash text not null,
 digest text not null, attempts integer not null default 0, created_at timestamptz not null default now(),used boolean not null default false
);
create index on public.scholarship_access_codes(email,created_at);
create index on public.scholarship_access_codes(ip_hash,created_at);
alter table public.scholarship_programs enable row level security;
alter table public.scholarship_applications enable row level security;
alter table public.scholarship_panel_members enable row level security;
alter table public.scholarship_journey_events enable row level security;
alter table public.scholarship_access_codes enable row level security;
revoke all on public.scholarship_programs,public.scholarship_applications,public.scholarship_panel_members,public.scholarship_journey_events,public.scholarship_access_codes from public,anon,authenticated;
grant all on public.scholarship_programs,public.scholarship_applications,public.scholarship_panel_members,public.scholarship_journey_events,public.scholarship_access_codes to service_role;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('scholarship-study','scholarship-study',false,31457280,array['application/pdf']);

-- Keep the existing paired booking service, but enforce verified progression on every booking call.
do $patch$
declare def text := pg_get_functiondef('public.scholarship_action(text,jsonb)'::regprocedure);
begin
 if position('return jsonb_build_object(''year'',yr);' in def)=0 or position('if not accepting then' in def)=0 then raise exception 'Unexpected scholarship action definition'; end if;
 def:=replace(def,'return jsonb_build_object(''year'',yr);',$copy$
    insert into public.scholarship_programs(year,material_path,material_name,questions)
    select yr,material_path,material_name,questions from public.scholarship_programs where year=cfg.year;
    return jsonb_build_object('year',yr);$copy$);
 def:=replace(def,'if not accepting then',$gate$
      if nullif(current_setting('bfc.verified_candidate_email',true),'') is distinct from lower(btrim(p_payload->>'email')) then raise exception 'Sign in to the scholarship candidate page to book.'; end if;
      if not accepting then$gate$);
 execute def;
end $patch$;

create function public.scholarship_journey(action text,p jsonb,verified_email text,actor uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $fn$
declare yr integer := (p->>'year')::integer; rnd public.scholarship_rounds; cfg public.scholarship_programs;
 a public.scholarship_applications; reg public.scholarship_registrations; slot public.scholarship_slots;
 code public.scholarship_access_codes; mail text:=lower(btrim(verified_email)); ts timestamptz:=clock_timestamp();
 exam_start timestamptz; exam_end timestamptz; within_exam boolean; reading boolean; booking boolean;
 panel_visible boolean; editable boolean; info jsonb; result jsonb; fields jsonb; bank jsonb; q jsonb; answer jsonb;
 idx integer; points integer:=0; person uuid; member_email text; reviewer_ids uuid[]:='{}'; evt jsonb:='{}';
begin
 if yr is null then select year into yr from public.scholarship_rounds order by (state='open') desc,year desc limit 1; end if;
 select * into strict rnd from public.scholarship_rounds where year=yr;
 select * into strict cfg from public.scholarship_programs where year=yr for share;
 exam_start:=cfg.study_at+interval '336 hours'; exam_end:=cfg.study_at+interval '504 hours';
 reading:=cfg.published and ts>=cfg.study_at and ts<exam_start;
 within_exam:=cfg.published and ts>=exam_start and ts<exam_end;
 editable:=cfg.published and rnd.state='open' and ts<cfg.study_at;
 info:=jsonb_build_object('year',yr,'state',rnd.state,'contact',rnd.contact_email,'published',cfg.published,
 'study_at',cfg.study_at,'exam_at',exam_start,'exam_end',exam_end,'booking_at',cfg.booking_at,'panel_release',cfg.panel_release,'applications_open',editable,'outcomes_released',cfg.outcomes_released,'server_now',ts);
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
 if mail is null then raise exception 'Verify your email to continue.'; end if;
 perform pg_advisory_xact_lock(hashtextextended('candidate:'||yr||':'||mail,0));
 select * into a from public.scholarship_applications where year=yr and email=mail for update;
 select * into reg from public.scholarship_registrations where round_year=yr and email=mail order by (status='confirmed') desc,created_at desc limit 1;
 select * into slot from public.scholarship_slots where id=reg.slot_id;
 if action in ('application-save','application-submit') then
   if not editable or a.submitted_at is not null or a.legacy is true then raise exception 'Applications are closed or this application has already been submitted.'; end if;
   fields:=jsonb_build_object('name',left(btrim(p->>'name'),200),'phone',left(btrim(p->>'phone'),50),'locality',left(btrim(p->>'locality'),200),'age',left(btrim(p->>'age'),3),'motivation',left(btrim(p->>'motivation'),5000),'goals',left(btrim(p->>'goals'),5000),'contribution',left(btrim(p->>'contribution'),5000));
   if action='application-submit' and (exists(select 1 from jsonb_each_text(fields) f where nullif(f.value,'') is null) or coalesce(fields->>'age','') !~ '^[0-9]{1,3}$' or length(fields->>'phone')<6 or length(fields->>'name')<2) then raise exception 'Complete all application fields before submitting.'; end if;
   insert into public.scholarship_applications(year,email,form,submitted_at) values(yr,mail,fields,case when action='application-submit' then ts end)
    on conflict(year,email) do update set form=excluded.form,submitted_at=excluded.submitted_at returning * into a;
 elsif action in ('exam-save','exam-submit') then
   if rnd.state='archived' or not within_exam or a.submitted_at is null or a.exam_submitted is not null or a.decision is not null then raise exception 'This exam is unavailable or has already been submitted.'; end if;
   if jsonb_typeof(p->'answers') is distinct from 'array' or jsonb_array_length(p->'answers')<>jsonb_array_length(cfg.questions) then raise exception 'Check your exam answers.'; end if;
   for idx in 0..jsonb_array_length(cfg.questions)-1 loop
     q:=cfg.questions->idx; answer:=p->'answers'->idx;
     if answer='null'::jsonb and action='exam-save' then continue; end if;
     if jsonb_typeof(answer)<>'number' or (answer::text)::integer not between 0 and jsonb_array_length(q->'options')-1 then raise exception 'Answer every question before submitting.'; end if;
     if answer=q->'correct' then points:=points+1; end if;
   end loop;
   update public.scholarship_applications set answers=p->'answers',exam_submitted=case when action='exam-submit' then ts end,
     exam_score=case when action='exam-submit' then round(100.0*points/jsonb_array_length(cfg.questions)) end where id=a.id returning * into a;
 end if;
 booking:=rnd.state='open' and cfg.published and ts>=cfg.booking_at and a.exam_submitted is not null and a.decision is null;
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
   'answers',case when within_exam then a.answers end,'exam_submitted',a.exam_submitted,'exam_score',case when ts>=exam_end then a.exam_score end,
   'trial_reviewed',a.trial_reviewed,'reservation',case when reg.id is not null then jsonb_build_object('start_time',slot.start_time,'status',reg.status) end,
   'slots',case when booking and reg.status is distinct from 'confirmed' then public.scholarship_action('public',jsonb_build_object('year',yr))->'slots' end,
   'panel_at',case when panel_visible then a.panel_at end,'panel_location',case when panel_visible then a.panel_location end,
   'decision',case when cfg.outcomes_released is not null then a.decision end,'decision_at',case when cfg.outcomes_released is not null then cfg.outcomes_released end,
   'material',case when action='study-read' and reading and a.submitted_at is not null and rnd.state<>'archived' then cfg.material_path end);
end $fn$;
revoke all on function public.scholarship_journey(text,jsonb,text,uuid) from public,anon,authenticated;
grant execute on function public.scholarship_journey(text,jsonb,text,uuid) to service_role;
insert into private.function_permission_manifest(signature,function_name,classification,allowed_roles,security_definer,fixed_search_path,rationale,reviewed_at)
values ('public.scholarship_journey(action text, p jsonb, verified_email text, actor uuid)','scholarship_journey','service_worker',array['service_role'],true,true,'Edge-only scholarship workflow. Separate candidate email verification, administrator MFA and named committee assignment.',current_date);
do $$begin
 if has_function_privilege('anon','public.scholarship_journey(text,jsonb,text,uuid)','execute')
    or has_function_privilege('authenticated','public.scholarship_journey(text,jsonb,text,uuid)','execute')
    or not has_function_privilege('service_role','public.scholarship_journey(text,jsonb,text,uuid)','execute')
 then raise exception 'Incorrect scholarship journey permissions'; end if;
end$$;
