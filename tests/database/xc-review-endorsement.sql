-- Regression using a completed XC test as the flight/evidence fixture.
-- All fixture records, endorsements and downstream changes are rolled back.
begin;
do $$
declare r public.flight_review_records%rowtype; attempt uuid; failed_attempt uuid; n integer; issued uuid;
begin
  select * into strict r from public.flight_review_records
  where review_type='raaus_cross_country_flight_test' and status='completed'
  order by created_at limit 1;
  perform set_config('request.jwt.claim.sub',r.reviewer_user_id::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',r.reviewer_user_id,'role','service_role','aal','aal2')::text,true);
  update public.endorsements set is_active=false
  where student_id=r.candidate_id and lower(btrim(type))='cross country';
  for n in 1..2 loop
    insert into public.flight_review_records
      (template_course_id,template_snapshot,candidate_id,reviewer_user_id,review_type,authority,
       review_date,flight_log_id,assessment_details,created_by)
    values (r.template_course_id,r.template_snapshot,r.candidate_id,r.reviewer_user_id,r.review_type,r.authority,
       r.review_date,r.flight_log_id,r.assessment_details,r.reviewer_user_id)
    returning id into attempt;
    insert into public.flight_review_record_items
      (review_record_id,template_item_key,section,code,title,guidance,required,result,sort_order)
    select attempt,template_item_key,section,code,title,guidance,required,
       case when n=1 then 'further_training' else 'satisfactory' end,sort_order
    from public.flight_review_record_items where review_record_id=r.id;
    if exists(select 1 from public.endorsements where student_id=r.candidate_id and lower(btrim(type))='cross country' and is_active) then
      raise exception 'Draft or further-training issued an endorsement';
    end if;
    update public.flight_review_records
    set status=case when n=1 then 'further_training_required' else 'completed' end,
        completion_date=case when n=2 then r.completion_date else null end,
        reviewer_sign_name='Rollback regression examiner',reviewer_sign_at=now(),
        reviewer_summary='Rollback regression assessment',remedial_plan='Rollback regression training',
        logbook_entry_confirmed=true,authority_submission_confirmed=true
    where id=attempt;
    if n=1 then failed_attempt:=attempt; end if;
  end loop;
  select id into strict issued from public.endorsements
  where student_id=r.candidate_id and type='Cross Country' and is_active
    and date_obtained=r.completion_date and instructor_id=r.reviewer_user_id and expiry_date is null;
  update public.flight_review_records set status=status where id=attempt;
  if (select count(*) from public.endorsements where student_id=r.candidate_id and lower(btrim(type))='cross country' and is_active)<>1 then
    raise exception 'Repeated save duplicated endorsement';
  end if;
  -- Another completed record must preserve the endorsement just created.
  update public.flight_review_records set status=status where id=r.id;
  if (select count(*) from public.endorsements where student_id=r.candidate_id and lower(btrim(type))='cross country' and is_active)<>1
     or not exists(select 1 from public.endorsements where id=issued and is_active) then
    raise exception 'Existing endorsement replaced or duplicated';
  end if;
end $$;
rollback;
select 'PASS: draft/further-training excluded; successful test issues correct endorsement; repeated completion and existing endorsements remain duplicate-free; fixtures rolled back' result;

-- Repeat explicitly without course enrolment.
-- Regression using a completed XC test as the flight/evidence fixture.
-- All fixture records, endorsements and downstream changes are rolled back.
begin;
do $$
declare r public.flight_review_records%rowtype; attempt uuid; failed_attempt uuid; n integer; issued uuid;
begin
  select * into strict r from public.flight_review_records
  where review_type='raaus_cross_country_flight_test' and status='completed'
  order by created_at limit 1;
  perform set_config('request.jwt.claim.sub',r.reviewer_user_id::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',r.reviewer_user_id,'role','service_role','aal','aal2')::text,true);
  -- Exercise the external-school path without an active course enrolment.
  update public.student_course_enrolments set status='withdrawn'
  where student_id=r.candidate_id and course_id in (
    select course_id from public.training_lessons where flight_review_template_id=r.template_course_id
  );
  update public.endorsements set is_active=false
  where student_id=r.candidate_id and lower(btrim(type))='cross country';
  for n in 1..2 loop
    insert into public.flight_review_records
      (template_course_id,template_snapshot,candidate_id,reviewer_user_id,review_type,authority,
       review_date,flight_log_id,assessment_details,created_by)
    values (r.template_course_id,r.template_snapshot,r.candidate_id,r.reviewer_user_id,r.review_type,r.authority,
       r.review_date,r.flight_log_id,r.assessment_details,r.reviewer_user_id)
    returning id into attempt;
    insert into public.flight_review_record_items
      (review_record_id,template_item_key,section,code,title,guidance,required,result,sort_order)
    select attempt,template_item_key,section,code,title,guidance,required,
       case when n=1 then 'further_training' else 'satisfactory' end,sort_order
    from public.flight_review_record_items where review_record_id=r.id;
    if exists(select 1 from public.endorsements where student_id=r.candidate_id and lower(btrim(type))='cross country' and is_active) then
      raise exception 'Draft or further-training issued an endorsement';
    end if;
    update public.flight_review_records
    set status=case when n=1 then 'further_training_required' else 'completed' end,
        completion_date=case when n=2 then r.completion_date else null end,
        reviewer_sign_name='Rollback regression examiner',reviewer_sign_at=now(),
        reviewer_summary='Rollback regression assessment',remedial_plan='Rollback regression training',
        logbook_entry_confirmed=true,authority_submission_confirmed=true
    where id=attempt;
    if n=1 then failed_attempt:=attempt; end if;
  end loop;
  if exists(select 1 from public.training_records where flight_review_record_id=attempt) then
    raise exception 'Standalone fixture unexpectedly linked to a course';
  end if;
  select id into strict issued from public.endorsements
  where student_id=r.candidate_id and type='Cross Country' and is_active
    and date_obtained=r.completion_date and instructor_id=r.reviewer_user_id and expiry_date is null;
  update public.flight_review_records set status=status where id=attempt;
  if (select count(*) from public.endorsements where student_id=r.candidate_id and lower(btrim(type))='cross country' and is_active)<>1 then
    raise exception 'Repeated save duplicated endorsement';
  end if;
  -- Another completed record must preserve the endorsement just created.
  update public.flight_review_records set status=status where id=r.id;
  if (select count(*) from public.endorsements where student_id=r.candidate_id and lower(btrim(type))='cross country' and is_active)<>1
     or not exists(select 1 from public.endorsements where id=issued and is_active) then
    raise exception 'Existing endorsement replaced or duplicated';
  end if;
end $$;
rollback;
select 'PASS: draft/further-training excluded; successful test issues correct endorsement; repeated completion and existing endorsements remain duplicate-free; fixtures rolled back' result;

