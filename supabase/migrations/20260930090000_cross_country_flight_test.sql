-- Cross-country test template and shared formal-test continuation workflow.
insert into public.training_courses(
 id,title,description,category,status,version,course_purpose,estimated_duration_hours,
 requires_student_acknowledgement,review_configuration,tags,created_by)
values('68e45a92-5b7d-4eb1-a886-17b6ebf4dd11',
 'RAAus RPC Cross-Country Flight Test',
 'Cross Country endorsement assessment for course students or external-school candidates. Record navigation evidence, actual test flight and outcome. Partial retests retain satisfactory competencies within 30 days of the original test; each attempt requires its own flight and completion steps.',
 'RAAus','published','1.0','flight_test',3,true,
 '{"authority":"raaus","checklist":[{"key":"XC-ADM-01","code":"XC-ADM-01","section":"Eligibility and training evidence","title":"Confirm RPC, aircraft group, membership and medical eligibility","guidance":"Sight current evidence for the aircraft group being tested. Record the certificate/member number and relevant expiries.","required":true},{"key":"XC-ADM-02","code":"XC-ADM-02","section":"Eligibility and training evidence","title":"Confirm examiner authority and test scope","guidance":"Record the applicable CFI/DCFI or examiner approval. Any delegated Senior Instructor testing requires current documented RAAus eligibility and CFI authorisation; a portal role alone is not evidence.","required":true},{"key":"XC-ADM-03","code":"XC-ADM-03","section":"Eligibility and training evidence","title":"Verify training school and supporting records","guidance":"Record the training school, instructor recommendation and logbook/training record references. For an external candidate, obtain and review the originating school records; portal course enrolment is not required.","required":true},{"key":"XC-PRE-01","code":"XC-PRE-01","section":"Eligibility and training evidence","title":"Confirm navigation theory examination or recognised credit","guidance":"Sight the navigation/meteorology examination result and any formally recognised equivalent. Record date, result and evidence reference.","required":true},{"key":"XC-PRE-02","code":"XC-PRE-02","section":"Eligibility and training evidence","title":"Verify cross-country experience and completion of training","guidance":"For the Group A/B training pathway, verify at least 10 hours dual navigation and 2 hours solo navigation, and applicable competency standards. Record navigation hours and any authorised credit or alternative pathway evidence.","required":true},{"key":"XC-PRE-03","code":"XC-PRE-03","section":"Eligibility and training evidence","title":"Confirm aircraft suitability and flight preparation","guidance":"Check aircraft registration, airworthiness, equipment, fuel endurance, loading, performance and limitations for the planned test.","required":true},{"key":"XC-NAV-01","code":"XC-NAV-01","section":"Cross-country competency assessment","title":"Prepare flight plan and comply with airspace requirements","guidance":"Assess current charts, weather, NOTAMs, route, terrain, airspace, alternates, daylight and fuel planning. Explain go/no-go decisions and relevant operating limits.","required":true},{"key":"XC-NAV-02","code":"XC-NAV-02","section":"Cross-country competency assessment","title":"Arrange flight notification and SARWATCH","guidance":"Provide the plan and search-and-rescue arrangements to a suitable person or service; establish reporting and overdue actions.","required":true},{"key":"XC-NAV-03","code":"XC-NAV-03","section":"Cross-country competency assessment","title":"Depart and establish planned track","guidance":"Assess departure planning, orientation, track interception and recording departure time. Apply relevant aerodrome and airspace procedures.","required":true},{"key":"XC-NAV-04","code":"XC-NAV-04","section":"Cross-country competency assessment","title":"Maintain navigation and correct track errors","guidance":"Use visual fixes, maps and dead reckoning; maintain the planned route and apply appropriate track corrections, including the one-in-sixty method.","required":true},{"key":"XC-NAV-05","code":"XC-NAV-05","section":"Cross-country competency assessment","title":"Monitor time, fuel and flight progress","guidance":"Maintain navigation records, revise estimates, monitor fuel and reserves, and complete waypoint and pre-descent checks.","required":true},{"key":"XC-NAV-06","code":"XC-NAV-06","section":"Cross-country competency assessment","title":"Demonstrate navigation at lower altitude within authorised limits","guidance":"Assess terrain, obstacles, visibility, map-reading and escape options using safe, lawful heights and aircraft limitations. This assessment does not grant a Low Level endorsement.","required":true},{"key":"XC-NAV-07","code":"XC-NAV-07","section":"Cross-country competency assessment","title":"Recognise uncertainty and apply lost procedures","guidance":"Establish a position, use landmarks and tracking features, seek radio or navigation assistance, and make a safe revised plan within fuel and daylight limits.","required":true},{"key":"XC-NAV-08","code":"XC-NAV-08","section":"Cross-country competency assessment","title":"Plan and conduct a diversion","guidance":"Select a suitable alternative, calculate revised track, time and fuel, maintain airspace and terrain clearance, and carry out the diversion.","required":true},{"key":"XC-NAV-09","code":"XC-NAV-09","section":"Cross-country competency assessment","title":"Complete destination arrival and close SARWATCH","guidance":"Obtain destination information, establish radio communication, conduct the arrival safely and cancel the search-and-rescue watch.","required":true},{"key":"XC-NAV-10","code":"XC-NAV-10","section":"Cross-country competency assessment","title":"Use electronic navigation as a supplement","guidance":"Demonstrate GPS/EFB limitations, cross-checking, database and power awareness, and a workable navigation method following device failure.","required":true},{"key":"XC-NAV-11","code":"XC-NAV-11","section":"Cross-country competency assessment","title":"Maintain safe command, communication and decision making","guidance":"Assess lookout, aircraft control, workload, weather decisions, radio use, threat management and response to abnormal situations throughout the test.","required":true},{"key":"XC-CMP-01","code":"XC-CMP-01","section":"Examiner completion","title":"Record the route, evidence and test outcome","guidance":"Document actual flight details and the standard demonstrated. Identify each component requiring further training and the remedial plan when applicable.","required":true},{"key":"XC-CMP-02","code":"XC-CMP-02","section":"Examiner completion","title":"Complete and sign the candidate logbook entry","guidance":"Record the Cross Country endorsement flight-test outcome, aircraft, date, duration and examiner details. Confirm the entry for this attempt.","required":true},{"key":"XC-CMP-03","code":"XC-CMP-03","section":"Examiner completion","title":"Record endorsement recommendation and authority paperwork","guidance":"For a pass, complete the applicable RAAus endorsement recommendation and record submission or handover arrangements. For further training, record the outstanding actions without recommending issue.","required":true},{"key":"XC-CMP-04","code":"XC-CMP-04","section":"Examiner completion","title":"Confirm candidate debrief and school handover","guidance":"Explain the outcome and any operating limitations. For an external candidate, record how the result and training requirements will be provided to their school.","required":true}],"review_type":"raaus_cross_country_flight_test","outcome_scheme":"pass_fail","validity_months":0,"source_documents":["RAAus Flight Operations Manual Issue 7.1.2, section 2.07 paragraph 11 and section 3.03","RAAus Syllabus of Flight Training Issue 7.1 (published September 2025), Unit 1.05 and Unit 2.03","Continuation uses the portal RPC test policy: 30 days from the original test; new flight required."],"required_evidence":[],"remedial_plan_label":"Unsatisfactory items and retraining required","resets_flight_review":false,"allowed_reviewer_roles":["cfi"],"candidate_ack_required":true,"minimum_flight_minutes":0,"minimum_ground_minutes":0,"reviewer_summary_label":"Formal findings or required follow-up","completion_button_label":"Pass cross-country flight test","requires_reviewer_summary":false,"requires_logbook_confirmation":true,"requires_authority_submission_confirmation":false}'::jsonb,
 array['RAAus','Cross Country','Flight test','External candidates'],
 'f0b05234-4be9-4791-86be-25a288fb54c3')
on conflict(id) do update set title=excluded.title,description=excluded.description,
 review_configuration=excluded.review_configuration,status=excluded.status,last_updated=now();

update public.training_lessons set flight_review_template_id='68e45a92-5b7d-4eb1-a886-17b6ebf4dd11'
where course_id='5eabb192-0e8f-4fbc-b282-2af2eab09ffc' and is_flight_test;

CREATE OR REPLACE FUNCTION public.prefill_rpc_flight_review_record()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  details jsonb := coalesce(new.assessment_details, '{}'::jsonb);
  candidate_membership_number text;
  candidate_membership_expiry date;
  examiner_membership_number text;
  total_hours numeric := 0;
  dual_hours numeric := 0;
  command_hours numeric := 0;
  raaus_hours numeric := 0;
  linked_booking_id uuid;
  linked_aircraft_id uuid;
  linked_aircraft_type text;
  linked_registration text;
  linked_start timestamptz;
  linked_duration numeric;
begin
  if new.review_type not in ('raaus_rpc_flight_test','raaus_cross_country_flight_test') then
    return new;
  end if;

  if new.flight_log_id is not null then
    select
      flight.booking_id,
      flight.aircraft_id,
      nullif(btrim(concat_ws(' ', aircraft.make, aircraft.model)), ''),
      aircraft.registration,
      flight.start_time,
      greatest(
        coalesce(flight.flight_duration, 0),
        coalesce(flight.dual_time, 0) + coalesce(flight.solo_time, 0)
      )
    into
      linked_booking_id,
      linked_aircraft_id,
      linked_aircraft_type,
      linked_registration,
      linked_start,
      linked_duration
    from public.flight_logs flight
    left join public.aircraft aircraft on aircraft.id = flight.aircraft_id
    where flight.id = new.flight_log_id;

    if found then
      new.booking_id := coalesce(linked_booking_id, new.booking_id);
      new.aircraft_id := linked_aircraft_id;
      new.aircraft_type := coalesce(linked_aircraft_type, '');
      new.registration := coalesce(linked_registration, '');
      new.flight_minutes := greatest(0, round(coalesce(linked_duration, 0) * 60)::integer);
      new.review_date := (linked_start at time zone 'Australia/Melbourne')::date;
    end if;
  end if;

  select student.raaus_id, student.licence_expiry
  into candidate_membership_number, candidate_membership_expiry
  from public.students student
  where student.id = new.candidate_id;

  if new.external_examiner_name is null then
    select student.raaus_id
    into examiner_membership_number
    from public.students student
    where student.id = new.reviewer_user_id;
  else
    examiner_membership_number := new.external_examiner_identifier;
  end if;

  select
    coalesce(sum(greatest(
      coalesce(flight.flight_duration, 0),
      coalesce(flight.dual_time, 0) + coalesce(flight.solo_time, 0)
    )), 0),
    coalesce(sum(coalesce(flight.dual_time, 0)), 0),
    coalesce(sum(coalesce(flight.solo_time, 0)), 0),
    coalesce(sum(
      case
        when aircraft.registration is null
          or upper(aircraft.registration) not like 'VH-%'
        then greatest(
          coalesce(flight.flight_duration, 0),
          coalesce(flight.dual_time, 0) + coalesce(flight.solo_time, 0)
        )
        else 0
      end
    ), 0)
  into total_hours, dual_hours, command_hours, raaus_hours
  from public.flight_logs flight
  left join public.aircraft aircraft on aircraft.id = flight.aircraft_id
  where flight.student_id = new.candidate_id
    and flight.start_time < ((new.review_date + 1)::timestamp at time zone 'Australia/Melbourne');

  if nullif(btrim(details->>'applicantMembershipNumber'), '') is null
     and nullif(btrim(candidate_membership_number), '') is not null then
    details := jsonb_set(details, '{applicantMembershipNumber}', to_jsonb(candidate_membership_number), true);
  end if;
  if nullif(btrim(details->>'applicantMembershipExpiry'), '') is null
     and candidate_membership_expiry is not null then
    details := jsonb_set(details, '{applicantMembershipExpiry}', to_jsonb(candidate_membership_expiry::text), true);
  end if;
  if nullif(btrim(details->>'examinerMembershipNumber'), '') is null
     and nullif(btrim(examiner_membership_number), '') is not null then
    details := jsonb_set(details, '{examinerMembershipNumber}', to_jsonb(examiner_membership_number), true);
  end if;
  if nullif(btrim(details->>'totalFlightHours'), '') is null then
    details := jsonb_set(details, '{totalFlightHours}', to_jsonb(round(total_hours, 1)), true);
  end if;
  if nullif(btrim(details->>'dualFlightHours'), '') is null then
    details := jsonb_set(details, '{dualFlightHours}', to_jsonb(round(dual_hours, 1)), true);
  end if;
  if nullif(btrim(details->>'commandFlightHours'), '') is null then
    details := jsonb_set(details, '{commandFlightHours}', to_jsonb(round(command_hours, 1)), true);
  end if;
  if nullif(btrim(details->>'raausFlightHours'), '') is null then
    details := jsonb_set(details, '{raausFlightHours}', to_jsonb(round(raaus_hours, 1)), true);
  end if;

  new.assessment_details := details;
  return new;
end
$function$;

CREATE OR REPLACE FUNCTION private.prepare_rpc_review()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare f public.flight_logs%rowtype; a public.aircraft%rowtype; root public.flight_review_records%rowtype; prior public.flight_review_records%rowtype;
begin
  if new.review_type not in ('raaus_rpc_flight_test','raaus_cross_country_flight_test') then return new; end if;
  -- Submitted attempts are historical evidence. Use a new attempt, never reopen one.
  if tg_op='UPDATE' and old.status in ('completed','further_training_required') then
    if (to_jsonb(new)-array['candidate_ack','candidate_ack_name','candidate_ack_at','updated_at','version','source_training_record_id']) is distinct from
       (to_jsonb(old)-array['candidate_ack','candidate_ack_name','candidate_ack_at','updated_at','version','source_training_record_id']) then
      raise exception 'This RAAus flight-test attempt is submitted. Start a new test attempt to record further assessment.';
    end if;
    return new;
  end if;
  if new.flight_log_id is not null then
    select * into f from public.flight_logs where id=new.flight_log_id;
    if not found or f.student_id is distinct from new.candidate_id or f.start_time is null or f.end_time is null or f.end_time<=f.start_time or f.end_time>now()
       or coalesce(f.dual_time,0)+coalesce(f.solo_time,0)<=0 then
      raise exception 'Attach an actual flight log for this candidate before submitting the RAAus flight test';
    end if;
    select * into a from public.aircraft where id=f.aircraft_id;
    new.booking_id:=f.booking_id;
    new.review_date:=(f.start_time at time zone 'Australia/Sydney')::date;
    new.flight_minutes:=round((coalesce(f.dual_time,0)+coalesce(f.solo_time,0))*60);
    new.aircraft_id:=f.aircraft_id;
    new.aircraft_type:=coalesce(nullif(f.private_aircraft_type,''),nullif(concat_ws(' ',a.make,a.model),''),'');
    new.registration:=coalesce(nullif(f.private_aircraft_registration,''),a.registration,'');
    if new.status='completed' then new.completion_date:=new.review_date; end if;
  end if;
  if new.retest_of_id is not null then
    if tg_op='UPDATE' and (new.retest_of_id is distinct from old.retest_of_id or new.retest_root_id is distinct from old.retest_root_id) then
      raise exception 'The original retest chain cannot be changed';
    end if;
    select * into prior from public.flight_review_records where id=new.retest_of_id;
    select * into root from public.flight_review_records where id=new.retest_root_id;
    if prior.status is distinct from 'further_training_required' or prior.candidate_id is distinct from new.candidate_id
       or prior.review_type is distinct from new.review_type or root.id is distinct from coalesce(prior.retest_root_id,prior.id)
       or new.template_snapshot is distinct from prior.template_snapshot then
      raise exception 'Retests must link to the same candidate and original unsuccessful RAAus flight-test assessment';
    end if;
    if new.flight_log_id is not null then
      if new.flight_log_id=prior.flight_log_id or f.start_time <= (select start_time from public.flight_logs where id=prior.flight_log_id) then
        raise exception 'A retest needs a different, later flight';
      end if;
      if new.review_date < root.review_date or new.review_date > root.review_date+30 then
        raise exception 'The 30-day retest window has ended. Start a full RAAus flight test instead.';
      end if;
    end if;
  elsif new.retest_root_id is not null or (tg_op='UPDATE' and old.retest_of_id is not null) then raise exception 'The retest chain cannot be removed';
  end if;
  if new.review_type='raaus_cross_country_flight_test' then
    new.assessment_details:=coalesce(new.assessment_details,'{}'::jsonb)||jsonb_build_object('endorsementsSought',jsonb_build_array('Cross Country'));
    if new.status='completed' and (
      nullif(btrim(new.assessment_details->>'trainingSchool'),'') is null
      or nullif(btrim(new.assessment_details->>'testRoute'),'') is null
      or nullif(new.assessment_details->>'navigationDualHours','') is null
      or nullif(new.assessment_details->>'navigationSoloHours','') is null
      or (new.assessment_details->>'navigationDualHours')::numeric<0
      or (new.assessment_details->>'navigationSoloHours')::numeric<0
    ) then raise exception 'Record the training school, test route and navigation experience before passing the cross-country test'; end if;
  end if;
  if new.status in ('completed','further_training_required') then
    if exists(select 1 from jsonb_array_elements(coalesce(new.template_snapshot->'review_configuration'->'checklist','[]')) t
      where coalesce((t->>'required')::boolean,false) and not exists(select 1 from public.flight_review_record_items i
        where i.review_record_id=new.id and i.template_item_key=t->>'key' and i.required)) then
      raise exception 'The RAAus flight-test assessment is missing required checklist components';
    end if;
    if new.flight_log_id is null then raise exception 'Attach the test flight log before submitting. Drafts do not require flight details.'; end if;
    if coalesce((new.assessment_details->>'detailsConfirmed')::boolean,false) is not true then
      raise exception 'Confirm the prefilled candidate and flight details before submitting';
    end if;
    if new.status='further_training_required' and not exists(select 1 from public.flight_review_record_items where review_record_id=new.id and result='further_training') then
      raise exception 'Mark the components requiring further training in the checklist';
    end if;
    if nullif(btrim(new.reviewer_sign_name),'') is null or new.reviewer_sign_at is null then raise exception 'Reviewer signature is required'; end if;
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION private.protect_submitted_rpc_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if old.review_type in ('raaus_rpc_flight_test','raaus_cross_country_flight_test') and old.status in ('completed','further_training_required') then
    raise exception 'Submitted RAAus flight-test assessments are retained as historical evidence';
  end if;
  return old;
end $function$;

CREATE OR REPLACE FUNCTION private.protect_rpc_review_item()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare r public.flight_review_records%rowtype; source public.flight_review_record_items%rowtype;
begin
  select * into r from public.flight_review_records where id=coalesce(new.review_record_id,old.review_record_id);
  if r.review_type in ('raaus_rpc_flight_test','raaus_cross_country_flight_test') and r.status in ('completed','further_training_required') then
    raise exception 'Submitted RAAus flight-test checklist evidence cannot be changed. Start a new test attempt.';
  end if;
  if tg_op <> 'DELETE' and new.carried_from_item_id is not null then
    select * into source from public.flight_review_record_items where id=new.carried_from_item_id;
    if source.review_record_id is distinct from r.retest_of_id or source.template_item_key is distinct from new.template_item_key
       or source.result is distinct from 'satisfactory' or new.result <> 'satisfactory' then
      raise exception 'Carried competency must come from the previous satisfactory assessment';
    end if;
  end if;
  if tg_op='UPDATE' and old.carried_from_item_id is not null and to_jsonb(new) is distinct from to_jsonb(old) then
    raise exception 'Previously satisfactory evidence is retained unchanged';
  end if;
  return case when tg_op='DELETE' then old else new end;
end $function$;

CREATE OR REPLACE FUNCTION public.start_rpc_retest(p_previous_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare p public.flight_review_records%rowtype; v_id uuid; root_id uuid;
begin
  if coalesce(auth.jwt()->>'aal','aal1')<>'aal2' or not private.can_manage_flight_reviews() or not private.current_user_can_conduct_flight_review(p_previous_id) then raise exception 'An authorised reviewer is required'; end if;
  select * into p from public.flight_review_records where id=p_previous_id for update;
  if not found or p.review_type not in ('raaus_rpc_flight_test','raaus_cross_country_flight_test') or p.status<>'further_training_required' or p.flight_log_id is null then
    raise exception 'Select a submitted unsuccessful RAAus flight test with an attached flight log';
  end if;
  select id into v_id from public.flight_review_records where retest_of_id=p.id and status in ('draft','in_progress') order by created_at limit 1;
  if found then return v_id; end if;
  root_id:=coalesce(p.retest_root_id,p.id);
  insert into public.flight_review_records(template_course_id,template_snapshot,candidate_id,reviewer_user_id,review_type,authority,review_date,
    retest_of_id,retest_root_id,assessment_details,candidate_objectives,created_by)
  values(p.template_course_id,p.template_snapshot,p.candidate_id,auth.uid(),p.review_type,p.authority,current_date,
    p.id,root_id,p.assessment_details-array['detailsConfirmed','examinerMembershipNumber','totalFlightHours','dualFlightHours','commandFlightHours'],'Reassess outstanding components from the previous flight test.',auth.uid()) returning id into v_id;
  insert into public.flight_review_record_items(review_record_id,template_item_key,section,code,title,guidance,required,result,notes,sort_order,carried_from_item_id)
  select v_id,template_item_key,section,code,title,guidance,required,
    case when result='satisfactory' and not (p.review_type='raaus_cross_country_flight_test' and code like 'XC-CMP-%') then 'satisfactory' else 'not_assessed' end,
    case when result='satisfactory' and not (p.review_type='raaus_cross_country_flight_test' and code like 'XC-CMP-%') then notes else '' end,sort_order,case when result='satisfactory' and not (p.review_type='raaus_cross_country_flight_test' and code like 'XC-CMP-%') then id else null end
  from public.flight_review_record_items where review_record_id=p.id;
  return v_id;
end $function$;

CREATE OR REPLACE FUNCTION private.sync_rpc_course_record(p_review_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare r public.flight_review_records%rowtype; l public.training_lessons%rowtype; f public.flight_logs%rowtype; tid uuid;
begin
  select * into r from public.flight_review_records where id=p_review_id;
  if r.review_type not in ('raaus_rpc_flight_test','raaus_cross_country_flight_test') or r.status not in ('completed','further_training_required') or r.flight_log_id is null then return; end if;
  update public.flight_logs set training_record_status='recorded' where id=r.flight_log_id;
  select lesson.* into l from public.training_lessons lesson join public.student_course_enrolments e on e.course_id=lesson.course_id
  where e.student_id=r.candidate_id and e.status in ('active','completed') and lesson.flight_review_template_id=r.template_course_id
  order by e.enrolled_at limit 1;
  if not found then return; end if;
  select * into f from public.flight_logs where id=r.flight_log_id;
  select id into tid from public.training_records where flight_review_record_id=r.id;
  if tid is null and r.source_training_record_id is not null then
    select id into tid from public.training_records where id=r.source_training_record_id and status='draft' and student_id=r.candidate_id;
  end if;
  if tid is null then
    insert into public.training_records(student_id,instructor_id,date,comments,status,flight_review_record_id)
      values(r.candidate_id,coalesce(r.reviewer_user_id,r.created_by),r.review_date,coalesce(f.comments,''),'draft',r.id) returning id into tid;
  end if;
  update public.training_records set course_id=l.course_id,lesson_id=l.id,flight_review_record_id=r.id,
    flight_log_id=f.id,booking_id=f.booking_id,date=r.review_date,aircraft_id=r.aircraft_id,aircraft_type=r.aircraft_type,registration=r.registration,
    dual_time_min=round(coalesce(f.dual_time,0)*60),solo_time_min=round(coalesce(f.solo_time,0)*60),
    comments=coalesce(f.comments,''),is_flight_review=true,flight_review_type=case when r.review_type='raaus_cross_country_flight_test' then 'RAAus RPC Cross-Country Flight Test' else 'RAAus RPC Flight Test' end,
    flight_review_result=case when r.status='completed' then 'pass' else 'fail' end,
    flight_review_notes=concat_ws(E'\n',nullif(r.reviewer_summary,''),nullif(r.remedial_plan,'')),
    instructor_sign_timestamp=r.reviewer_sign_at,status='submitted',updated_at=now()
  where id=tid;
  if r.source_training_record_id is distinct from tid then
    update public.flight_review_records set source_training_record_id=tid where id=r.id;
  end if;
  update public.flight_logs set training_record_status='recorded' where id=f.id;
end $function$;

CREATE OR REPLACE FUNCTION public.validate_flight_review_completion()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  config jsonb := coalesce(new.template_snapshot->'review_configuration', '{}'::jsonb);
  minimum_ground integer := coalesce((config->>'minimum_ground_minutes')::integer, 0);
  minimum_flight integer := coalesce((config->>'minimum_flight_minutes')::integer, 0);
  validity_months integer := coalesce((config->>'validity_months')::integer, 0);
  missing_required integer;
  evidence_type text;
  rpc_endorsements jsonb;
begin
  if new.status = 'completed' and old.status is distinct from 'completed' then
    select count(*) into missing_required
    from public.flight_review_record_items item
    where item.review_record_id = new.id
      and item.required
      and item.result <> 'satisfactory';

    if missing_required > 0 then
      raise exception '% required review items have not been assessed as satisfactory', missing_required;
    end if;
    if new.completion_date is null then
      raise exception 'Completion date is required';
    end if;
    if nullif(trim(new.reviewer_sign_name), '') is null or new.reviewer_sign_at is null then
      raise exception 'Reviewer signature is required';
    end if;
    if coalesce((config->>'requires_reviewer_summary')::boolean, false)
       and nullif(trim(new.reviewer_summary), '') is null then
      raise exception 'Examiner notes and outcome summary are required';
    end if;
    if (new.ground_minutes < minimum_ground or new.flight_minutes < minimum_flight)
       and nullif(trim(new.minimums_override_reason), '') is null then
      raise exception 'Review duration is below the template minimum; record an override reason';
    end if;
    if (new.review_type = 'raaus_bfr'
        or coalesce((config->>'requires_logbook_confirmation')::boolean, false))
       and not new.logbook_entry_confirmed then
      raise exception 'The candidate logbook entry must be confirmed';
    end if;
    if (new.review_type = 'raaus_bfr'
        or coalesce((config->>'requires_authority_submission_confirmation')::boolean, false))
       and not new.authority_submission_confirmed then
      raise exception 'The RAAus form submission must be confirmed';
    end if;

    rpc_endorsements := new.assessment_details->'endorsementsSought';
    if new.review_type in ('raaus_rpc_flight_test','raaus_cross_country_flight_test') and (
      nullif(trim(new.assessment_details->>'applicantMembershipNumber'), '') is null
      or nullif(trim(new.assessment_details->>'applicantMembershipExpiry'), '') is null
      or nullif(trim(new.assessment_details->>'totalFlightHours'), '') is null
      or nullif(trim(new.assessment_details->>'dualFlightHours'), '') is null
      or nullif(trim(new.assessment_details->>'commandFlightHours'), '') is null
      or nullif(trim(new.assessment_details->>'raausFlightHours'), '') is null
      or rpc_endorsements is null
      or (jsonb_typeof(rpc_endorsements) = 'array' and jsonb_array_length(rpc_endorsements) = 0)
      or (jsonb_typeof(rpc_endorsements) = 'string' and nullif(trim(new.assessment_details->>'endorsementsSought'), '') is null)
    ) then
      raise exception 'Complete the RAAus applicant and aeronautical experience details';
    end if;

    for evidence_type in
      select jsonb_array_elements_text(coalesce(config->'required_evidence', '[]'::jsonb))
    loop
      if not exists (
        select 1 from public.flight_review_attachments attachment
        where attachment.review_record_id = new.id
          and attachment.category = evidence_type
      ) then
        raise exception 'Required evidence is missing: %', evidence_type;
      end if;
    end loop;

    if validity_months > 0 and new.next_review_due is null then
      new.next_review_due := new.completion_date + make_interval(months => validity_months);
    end if;
  end if;
  return new;
end
$function$;

select private.assert_function_permission_manifest();

