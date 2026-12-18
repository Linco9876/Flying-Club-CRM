-- Apply the private-aircraft booking rule to saving, recurring bookings and preflight rechecks.
create or replace function private.booking_licence_medical_results(b public.bookings,p_start timestamptz,p_end timestamptz) returns jsonb
language plpgsql stable security definer set search_path=public,private as $$
declare zone text; first_day date; last_day date; pilot jsonb; instructor jsonb; course_type text; course_result jsonb; operation text; dual_class2 boolean;
 restricted_casa_types text[]:='{}';
 aircraft_weight numeric;
 private_booking_result jsonb;
begin
 -- The reserved private-aircraft option books an instructor for a non-fleet aircraft.
 if b.aircraft_id='00000000-0000-4000-8000-000000000001'::uuid then
   private_booking_result:=jsonb_build_object(
     'eligible',true,'status','not_required',
     'reason','The portal does not assess licences or medicals for private aircraft bookings.'
   );
   return jsonb_build_object('status','not_required','pilot',private_booking_result,
     'instructor',case when b.instructor_id is not null then private_booking_result end);
 end if;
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
declare private_booking boolean:=coalesce(new.aircraft_id='00000000-0000-4000-8000-000000000001'::uuid,false);
begin
 new.medical_operation:=case when not private_booking and new.external_instructor_name is null
   then private.casa_class2_booking_operation(new) end;
 if tg_op='UPDATE' and (not private_booking or old.medical_eligibility_snapshot->>'status'='not_required')
   and (new.student_id,new.instructor_id,new.aircraft_id,new.start_time,new.end_time,new.private_aircraft_registration,new.status,new.booking_kind,new.is_guest_booking,new.deleted_at,new.booking_purpose,new.trial_flight_voucher_id,new.medical_operation,new.external_instructor_name) is not distinct from (old.student_id,old.instructor_id,old.aircraft_id,old.start_time,old.end_time,old.private_aircraft_registration,old.status,old.booking_kind,old.is_guest_booking,old.deleted_at,old.booking_purpose,old.trial_flight_voucher_id,old.medical_operation,old.external_instructor_name) then
   new.medical_eligibility_snapshot:=old.medical_eligibility_snapshot;return new;
 end if;
 if new.status in ('cancelled','no-show') or new.deleted_at is not null then return new;end if;
 new.medical_eligibility_snapshot:=private.booking_licence_medical_results(new,new.start_time,new.end_time);
 if new.start_time>=now() then
   if new.medical_eligibility_snapshot->'pilot'->>'eligible'='false' then raise exception 'Pilot licence/medical: %',new.medical_eligibility_snapshot->'pilot'->>'reason';end if;
   if new.medical_eligibility_snapshot->'instructor'->>'eligible'='false' then raise exception 'Instructor licence/medical: %',new.medical_eligibility_snapshot->'instructor'->>'reason';end if;
 end if;
 return new;
end $$;
