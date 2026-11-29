-- Integration regression: requires an existing draft PAX review without attachments.
-- Run against a database with the PAX migration installed. Always rolls back fixtures.
begin;
select set_config('request.jwt.claim.sub','f0b05234-4be9-4791-86be-25a288fb54c3',true);
select set_config('request.jwt.claims','{"sub":"f0b05234-4be9-4791-86be-25a288fb54c3","role":"service_role","aal":"aal2"}',true);
do $$
declare r public.flight_review_records%rowtype; before_currency jsonb; after_currency jsonb; issued uuid;
begin
  select * into strict r from public.flight_review_records
  where review_type='raaus_pax_endorsement' and status='draft' limit 1;
  select jsonb_build_array(last_flight_review,last_raaus_bfr_date,last_casa_afr_date)
  into before_currency from public.students where id=r.candidate_id;
  -- Transaction-only fixture: leave all existing endorsements untouched after rollback.
  update public.endorsements set is_active=false where student_id=r.candidate_id and type='Passenger Carrying';
  update public.flight_review_records set status='draft' where id=r.id;
  if exists(select 1 from public.endorsements where student_id=r.candidate_id and type='Passenger Carrying' and is_active) then
    raise exception 'Draft issued an endorsement';
  end if;
  if exists(select 1 from public.flight_review_attachments where review_record_id=r.id) then
    raise exception 'Fixture must have no evidence uploads';
  end if;
  update public.flight_review_records set status='further_training_required',
    remedial_plan='Rollback regression fixture', reviewer_summary='Rollback regression fixture'
  where id=r.id;
  if exists(select 1 from public.endorsements where student_id=r.candidate_id and type='Passenger Carrying' and is_active) then
    raise exception 'Further training issued an endorsement';
  end if;
  update public.flight_review_record_items set result='satisfactory' where review_record_id=r.id;
  update public.flight_review_records set status='completed', completion_date=current_date,
    reviewer_sign_name='Rollback regression fixture', reviewer_sign_at=now(),
    logbook_entry_confirmed=true,authority_submission_confirmed=true
  where id=r.id;
  select id into strict issued from public.endorsements
  where student_id=r.candidate_id and type='Passenger Carrying' and is_active
    and date_obtained=current_date and instructor_id=r.reviewer_user_id and expiry_date is null;
  update public.flight_review_records set status='completed' where id=r.id;
  if (select count(*) from public.endorsements where student_id=r.candidate_id and type='Passenger Carrying' and is_active) <> 1 then
    raise exception 'Duplicate endorsement created';
  end if;
  select jsonb_build_array(last_flight_review,last_raaus_bfr_date,last_casa_afr_date)
  into after_currency from public.students where id=r.candidate_id;
  if before_currency is distinct from after_currency then raise exception 'PAX changed BFR currency'; end if;
end $$;
rollback;
select 'PASS: draft and further-training do not issue; completion without uploads issues dated endorsement; repeated completion does not duplicate; BFR unchanged; all test changes rolled back' as result;
