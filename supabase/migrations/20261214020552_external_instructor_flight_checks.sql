alter table public.bookings add column external_instructor_name text;
alter table public.flight_logs add column external_instructor_name text;

comment on column public.bookings.external_instructor_name is
  'Instructor named by club staff for an external flight check. Never a BFC instructor assignment.';
comment on column public.flight_logs.external_instructor_name is
  'Instructor name copied from the external flight check booking at logging time.';

create function private.guard_external_instructor_booking() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  new.external_instructor_name := nullif(btrim(regexp_replace(new.external_instructor_name, '[[:space:]]+', ' ', 'g')), '');
  if tg_op='UPDATE' then
    if new.external_instructor_name is null and old.external_instructor_name is null then return new; end if;
    if (new.external_instructor_name,new.student_id,new.instructor_id,new.aircraft_id,new.booking_kind,
        new.is_guest_booking,new.trial_flight_voucher_id,new.start_time,new.end_time)
      is not distinct from
       (old.external_instructor_name,old.student_id,old.instructor_id,old.aircraft_id,old.booking_kind,
        old.is_guest_booking,old.trial_flight_voucher_id,old.start_time,old.end_time)
      and not (old.status in ('cancelled','no-show') and new.status not in ('cancelled','no-show'))
      and not (old.deleted_at is not null and new.deleted_at is null) then
      return new;
    end if;
    if coalesce(old.flight_logged,false) or exists(select 1 from public.flight_logs where booking_id=old.id) then
      raise exception 'The crew and booking times of a logged external flight check cannot be changed.';
    end if;
  elsif new.external_instructor_name is null then
    return new;
  end if;

  if auth.role() is distinct from 'service_role' and not coalesce(
    public.current_user_has_staff_role() and public.current_user_has_full_portal_access()
      and exists (select 1 from public.users where id=auth.uid() and is_active), false) then
    raise exception 'Club staff must set or change the external instructor booking.' using errcode='42501';
  end if;

  if new.external_instructor_name is not null and (
    char_length(new.external_instructor_name)>120 or new.student_id is null or new.instructor_id is not null
    or new.booking_kind is distinct from 'flight' or coalesce(new.is_guest_booking,false)
    or new.trial_flight_voucher_id is not null or new.aircraft_id is null
    or new.aircraft_id='00000000-0000-4000-8000-000000000001'::uuid
  ) then
    raise exception 'Enter an external instructor name of 120 characters or fewer for a club aircraft booking with a portal pilot.';
  end if;
  return new;
end $$;
revoke all on function private.guard_external_instructor_booking() from public,anon,authenticated;

create trigger aa_guard_external_instructor_booking before insert or update on public.bookings
for each row execute function private.guard_external_instructor_booking();

create function private.snapshot_external_instructor_log() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare booked public.bookings;
begin
  if tg_op='UPDATE' and old.external_instructor_name is not null then
    if (new.booking_id,new.student_id,new.aircraft_id,new.external_instructor_name) is distinct from
       (old.booking_id,old.student_id,old.aircraft_id,old.external_instructor_name) then
      raise exception 'An external flight log keeps its original booking, pilot, aircraft and instructor.';
    end if;
  elsif tg_op='INSERT' or new.booking_id is distinct from old.booking_id or new.external_instructor_name is not null then
    select * into booked from public.bookings where id=new.booking_id for no key update;
    if booked.external_instructor_name is not null then
      if tg_op='UPDATE' or new.student_id is distinct from booked.student_id or new.aircraft_id is distinct from booked.aircraft_id then
        raise exception 'Log the external flight check against its original booking, pilot and aircraft.';
      end if;
      new.external_instructor_name := booked.external_instructor_name;
    elsif new.external_instructor_name is not null then
      raise exception 'An external flight log requires an external instructor on its booking.';
    end if;
  end if;

  if new.external_instructor_name is not null then
    if new.instructor_id is not null or new.flight_duration is null or new.flight_duration<=0
      or new.dual_time is distinct from new.flight_duration or coalesce(new.solo_time,0)<>0 then
      raise exception 'Log all flight time with the external instructor as dual.';
    end if;
    new.training_record_status := 'dismissed';
  end if;
  return new;
end $$;
revoke all on function private.snapshot_external_instructor_log() from public,anon,authenticated;

-- Snapshot the crew before the existing pricing triggers compute the charge.
create trigger a00_snapshot_external_instructor_log before insert or update on public.flight_logs
for each row execute function private.snapshot_external_instructor_log();

create or replace function private.booking_licence_medical_results(b public.bookings,p_start timestamptz,p_end timestamptz) returns jsonb
language plpgsql stable security definer set search_path=public,private as $$
declare zone text; first_day date; last_day date; pilot jsonb; instructor jsonb; course_type text; course_result jsonb; operation text; dual_class2 boolean;
 restricted_casa_types text[]:='{}';
 aircraft_weight numeric;
begin
 if b.booking_kind='ground' or b.aircraft_id is null then return jsonb_build_object('pilot',jsonb_build_object('eligible',true,'reason','No aircraft operation to assess.'));end if;
 select timezone into zone from public.organisation_settings limit 1;
 first_day:=(p_start at time zone coalesce(zone,'Australia/Sydney'))::date;
 last_day:=(p_end at time zone coalesce(zone,'Australia/Sydney'))::date;
 operation:=case when b.external_instructor_name is null then private.casa_class2_booking_operation(b) end;
 dual_class2:=coalesce(operation='casa_dual_class2'
   and (p_end at time zone 'Australia/Sydney')::date<=date '2027-05-31',false);
 if b.external_instructor_name is not null then
   pilot:=jsonb_build_object('eligible',true,'reason','External flight check with a staff-assigned instructor.');
   instructor:=jsonb_build_object('eligible',true,'reason','External instructor recorded by club staff.');
 elsif b.instructor_id is not null then
   instructor:=private.assess_aircraft_licences_for_operation(b.instructor_id,b.aircraft_id,first_day,last_day,true,b.private_aircraft_registration,false,dual_class2);
   if operation='casa_dual_class2' and not dual_class2
     and instructor->>'reason' like '%accepted medical missing, expired or missing required evidence.' then
     instructor:=instructor||jsonb_build_object('reason','The CASA Class 2 flight training exemption ends on 31 May 2027. Check the medical required for these dates.');
   end if;
   pilot:=jsonb_build_object('eligible',true,'reason','Supervised flight: the instructor must satisfy the aircraft licence and medical requirements.');
   -- Keep explicitly configured training-course medical requirements for students.
   if not coalesce(b.is_guest_booking,false) then
     for course_type in select c.completion_licence_type from public.student_course_enrolments e join public.training_courses c on c.id=e.course_id
       left join public.users u on u.id=e.student_id left join public.students s on s.id=u.id
       where e.student_id=b.student_id and e.status='active' and (c.medical_requirement_mode='required' or (c.medical_requirement_mode='age_threshold' and extract(year from age(last_day,coalesce(s.date_of_birth,u.date_of_birth)))>=c.medical_requirement_age)) loop
       course_result:=case when nullif(trim(course_type),'') is null then private.assess_aircraft_licences(b.student_id,b.aircraft_id,first_day,last_day,false,b.private_aircraft_registration,true) else private.assess_licence_medical(b.student_id,course_type,first_day,last_day,false) end;
       if course_result->>'eligible'<>'true' then pilot:=course_result;exit;end if;
     end loop;
   end if;
 else
   if operation='casa_private_class2' then
     select nullif(max_weight,0) into aircraft_weight from public.aircraft where id=b.aircraft_id;
     if aircraft_weight is null or (aircraft_weight>0 and aircraft_weight<8618) then
       restricted_casa_types:=array_append(restricted_casa_types,'casa-basic-class-2');
     end if;
     if aircraft_weight is null or (aircraft_weight>0 and aircraft_weight<=2000) then
       restricted_casa_types:=array_append(restricted_casa_types,'casa-class-5');
     end if;
     if aircraft_weight is null or (aircraft_weight>0 and aircraft_weight<=1500) then
       restricted_casa_types:=array_append(restricted_casa_types,'casa-rampc');
     end if;
   end if;
   pilot:=private.assess_aircraft_licences_for_operation(b.student_id,b.aircraft_id,first_day,last_day,false,b.private_aircraft_registration,false,coalesce(operation='casa_private_class2',false),restricted_casa_types);
 end if;
 if exists(select 1 from public.member_medicals where user_id=b.student_id and status='suspended') then pilot:=jsonb_build_object('eligible',false,'reason','Medical restriction requires staff review.');end if;
 return jsonb_build_object('checkedAt',now(),'flightDate',first_day,'medicalOperation',operation,'pilot',pilot,'instructor',instructor);
end $$;

create or replace function private.assess_booking_medicals() returns trigger
language plpgsql security definer set search_path=public,private as $$
declare participant text;
begin
 new.medical_operation:=case when new.external_instructor_name is null then private.casa_class2_booking_operation(new) end;
 if tg_op='UPDATE' and (new.student_id,new.instructor_id,new.aircraft_id,new.start_time,new.end_time,new.private_aircraft_registration,new.status,new.booking_kind,new.is_guest_booking,new.deleted_at,new.booking_purpose,new.trial_flight_voucher_id,new.medical_operation,new.external_instructor_name) is not distinct from (old.student_id,old.instructor_id,old.aircraft_id,old.start_time,old.end_time,old.private_aircraft_registration,old.status,old.booking_kind,old.is_guest_booking,old.deleted_at,old.booking_purpose,old.trial_flight_voucher_id,old.medical_operation,old.external_instructor_name) then
   new.medical_eligibility_snapshot:=old.medical_eligibility_snapshot;return new;
 end if;
 if new.status in ('cancelled','no-show') or new.deleted_at is not null then return new;end if;
 new.medical_eligibility_snapshot:=private.booking_licence_medical_results(new,new.start_time,new.end_time);
 -- Only booking-time classification is deferred. Never turn an unknown aircraft
 -- into a successful licence check, or defer a real medical restriction.
 if new.aircraft_id='00000000-0000-4000-8000-000000000001'::uuid
   and nullif(btrim(new.private_aircraft_registration),'') is null then
   foreach participant in array array['pilot','instructor'] loop
     if new.medical_eligibility_snapshot->participant->>'reason' = 'Private aircraft registration needs staff review to identify its required licences.' then
       new.medical_eligibility_snapshot:=jsonb_set(new.medical_eligibility_snapshot,array[participant],
         jsonb_build_object('eligible',null,'status','pending_aircraft_details',
           'reason','Aircraft-specific licence and medical checks are pending private aircraft registration.'));
     end if;
   end loop;
 end if;
 if new.start_time>=now() then
   if new.medical_eligibility_snapshot->'pilot'->>'eligible'='false' then raise exception 'Pilot licence/medical: %',new.medical_eligibility_snapshot->'pilot'->>'reason';end if;
   if new.medical_eligibility_snapshot->'instructor'->>'eligible'='false' then raise exception 'Instructor licence/medical: %',new.medical_eligibility_snapshot->'instructor'->>'reason';end if;
 end if;
 return new;
end $$;

CREATE OR REPLACE FUNCTION public.enforce_aircraft_solo_hire_qualifications()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  aircraft_row public.aircraft%ROWTYPE;
  meets_all_endorsements boolean;
  meets_any_endorsement boolean;
  meets_all_licences boolean;
  meets_any_licence boolean;
BEGIN
  IF NEW.aircraft_id IS NULL OR NEW.instructor_id IS NOT NULL OR NEW.external_instructor_name IS NOT NULL OR NEW.deleted_at IS NOT NULL THEN
    RETURN NEW;
  END IF;

  SELECT * INTO aircraft_row FROM public.aircraft WHERE id = NEW.aircraft_id;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  SELECT NOT EXISTS (
    SELECT 1 FROM unnest(aircraft_row.required_endorsement_all_types) required
    WHERE NOT EXISTS (
      SELECT 1 FROM public.endorsements held
      WHERE held.student_id = NEW.student_id AND held.is_active
        AND (held.expiry_date IS NULL OR held.expiry_date >= CURRENT_DATE)
        AND lower(trim(held.type)) = lower(trim(required))
    )
  ) INTO meets_all_endorsements;

  SELECT cardinality(aircraft_row.required_endorsement_types) = 0 OR EXISTS (
    SELECT 1 FROM public.endorsements held
    WHERE held.student_id = NEW.student_id AND held.is_active
      AND (held.expiry_date IS NULL OR held.expiry_date >= CURRENT_DATE)
      AND EXISTS (
        SELECT 1 FROM unnest(aircraft_row.required_endorsement_types) required
        WHERE lower(trim(required)) = lower(trim(held.type))
      )
  ) INTO meets_any_endorsement;

  SELECT NOT EXISTS (
    SELECT 1 FROM unnest(aircraft_row.required_licence_all_types) required
    WHERE NOT EXISTS (
      SELECT 1 FROM public.licences held
      WHERE held.student_id = NEW.student_id
        AND held.verification_status = 'verified'
        AND held.is_active
        AND (held.expiry_date IS NULL OR held.expiry_date >= CURRENT_DATE)
        AND lower(trim(held.type)) = lower(trim(required))
    )
  ) INTO meets_all_licences;

  SELECT cardinality(aircraft_row.required_licence_types) = 0 OR EXISTS (
    SELECT 1 FROM public.licences held
    WHERE held.student_id = NEW.student_id
      AND held.verification_status = 'verified'
      AND held.is_active
      AND (held.expiry_date IS NULL OR held.expiry_date >= CURRENT_DATE)
      AND EXISTS (
        SELECT 1 FROM unnest(aircraft_row.required_licence_types) required
        WHERE lower(trim(required)) = lower(trim(held.type))
      )
  ) INTO meets_any_licence;

  IF NOT (meets_all_endorsements AND meets_any_endorsement AND meets_all_licences AND meets_any_licence) THEN
    RAISE EXCEPTION 'Pilot does not hold the verified licences and endorsements required for solo hire of this aircraft'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

drop trigger enforce_aircraft_solo_hire_qualifications_trigger on public.bookings;
create trigger enforce_aircraft_solo_hire_qualifications_trigger
before insert or update of student_id,instructor_id,external_instructor_name,aircraft_id,deleted_at on public.bookings
for each row execute function public.enforce_aircraft_solo_hire_qualifications();

create or replace view public.calendar_booking_public
with (security_invoker = false, security_barrier = true)
as
with viewer as (
  select
    auth.uid() as uid,
    public.current_user_has_staff_role() as is_staff,
    public.current_user_has_full_portal_access() as has_full_access
)
select
  b.id,
  b.student_id,
  b.instructor_id,
  b.aircraft_id,
  b.start_time,
  b.end_time,
  case when viewer.is_staff or b.student_id = viewer.uid then b.payment_type else null end as payment_type,
  case when viewer.is_staff or b.student_id = viewer.uid then b.notes else null end as notes,
  b.status,
  coalesce(b.has_conflict, false) as has_conflict,
  b.deleted_at,
  coalesce(b.flight_logged, false) as flight_logged,
  case when viewer.is_staff or b.student_id = viewer.uid then b.flight_type_id else null end as flight_type_id,
  case when viewer.is_staff or b.student_id = viewer.uid then b.trial_flight_voucher_id else null end as trial_flight_voucher_id,
  b.is_guest_booking,
  case when viewer.is_staff or b.student_id = viewer.uid then b.guest_name else null end as guest_name,
  case when viewer.is_staff or b.student_id = viewer.uid then b.guest_email else null end as guest_email,
  case when viewer.is_staff or b.student_id = viewer.uid then b.guest_phone else null end as guest_phone,
  case
    when viewer.is_staff or b.student_id = viewer.uid then coalesce(b.guest_name, hirer.name)
    else null
  end as hirer_name,
  instructor.name as instructor_name,
  b.recurrence_series_id,
  b.recurrence_occurrence_index,
  b.recurrence_occurrence_count,
  b.recurrence_notifications_finalised_at,
  b.private_aircraft_type,
  b.private_aircraft_registration,
  b.medical_operation,
  case when viewer.is_staff or b.student_id = viewer.uid then b.external_instructor_name end as external_instructor_name
from public.bookings b
cross join viewer
left join public.users hirer on hirer.id = b.student_id
left join public.users instructor on instructor.id = b.instructor_id
where viewer.has_full_access;

-- Preserve the existing PAYG, prepaid, levy and shared-payer rules. Only the
-- hourly instructor component is changed, while the log keeps dual time.
do $$
declare
  fn regprocedure;
  definition text;
  original text;
begin
  foreach fn in array array['private.prepare_scoped_flight_billing()'::regprocedure,
                            'private.guard_shared_flight_charge()'::regprocedure] loop
    definition := pg_get_functiondef(fn);
    original := definition;
    if fn='private.prepare_scoped_flight_billing()'::regprocedure then
      definition := replace(definition, ' dual_hours:=greatest', E' if new.external_instructor_name is not null then rate.dual_rate:=rate.solo_rate; end if;\n dual_hours:=greatest');
    else
      definition := replace(definition, '  charge := case', E'  if new.external_instructor_name is not null then rate.dual_rate:=rate.solo_rate; end if;\n  charge := case');
    end if;
    if definition=original then
      raise exception 'Could not update aircraft-hire pricing in %', fn;
    end if;
    execute definition;
  end loop;
end $$;

-- Extend the atomic recurring edit. Omission preserves each occurrence's
-- existing external name, so older clients can continue calling the RPC.
do $$
declare
  old_signature regprocedure := 'public.update_recurring_booking_series_with_medicals(uuid,timestamptz,timestamptz,uuid,uuid,uuid,text,text,text,uuid,boolean,text,text,text,uuid,uuid,text,text,uuid,text,text,text,text,text)'::regprocedure;
  qualified_name constant text := 'public.update_recurring_booking_series_with_medicals';
  original text := pg_get_functiondef(old_signature);
  definition text;
  old_identity text := pg_get_function_identity_arguments(old_signature);
  new_identity text := old_identity || ', p_external_instructor_name text';
begin
  definition := replace(original, 'p_medical_operation text DEFAULT NULL::text)', 'p_medical_operation text DEFAULT NULL::text, p_external_instructor_name text DEFAULT NULL::text)');
  if definition=original or strpos(definition, '           instructor_id = p_instructor_id,')=0 then
    raise exception 'Could not extend the recurring booking editor.';
  end if;
  definition := replace(definition, '           instructor_id = p_instructor_id,', $assign$
           instructor_id = p_instructor_id,
           external_instructor_name = case
             when p_external_instructor_name is not null then nullif(btrim(p_external_instructor_name),'')
             when p_instructor_id is not null then null
             else b.external_instructor_name
           end,$assign$);
  execute definition;
  execute format('revoke all on function %s(%s) from public,anon',qualified_name,new_identity);
  execute format('grant execute on function %s(%s) to authenticated,service_role',qualified_name,new_identity);
  execute format('drop function %s(%s)',qualified_name,old_identity);
  update private.function_permission_manifest
  set signature=format('%s(%s)',qualified_name,new_identity),
      rationale='Authorised atomic series edits apply the same external instructor assignment and medical rules as a single booking.',
      reviewed_at=date '2026-12-14'
  where signature=format('%s(%s)',qualified_name,old_identity);
end $$;

select private.assert_function_permission_manifest();
