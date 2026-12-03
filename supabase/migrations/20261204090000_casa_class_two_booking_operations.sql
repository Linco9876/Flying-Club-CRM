-- Apply CASA Class 2 to an explicitly confirmed booking operation.
-- CASR 61.415(2) covers private privileges. CASA EX32/24 section 81 covers
-- eligible Australian flights, including dual instruction, through 31 May 2027.
alter table public.bookings drop constraint bookings_medical_operation_check;
alter table public.bookings add constraint bookings_medical_operation_check
  check (medical_operation in ('raaus_pilot','casa_private','casa_class1','casa_private_class2','casa_dual_class2'))
  not valid;
alter table public.bookings validate constraint bookings_medical_operation_check;


create or replace function private.assess_licence_medical_for_operation(p_user uuid,p_type text,p_at date,p_through date,p_instructing boolean,p_class2_allowed boolean) returns jsonb
language plpgsql stable set search_path=public,private as $$
declare rule jsonb; accepted jsonb; r public.member_medicals%rowtype; dob date; expiry date;
begin
 if p_at is null or p_through is null or p_through<p_at then return jsonb_build_object('eligible',false,'reason','Valid flight dates are required.');end if;
 if exists(select 1 from public.member_medicals where user_id=p_user and status='suspended') then return jsonb_build_object('eligible',false,'reason','Medical restriction requires staff review.');end if;
 select licence_medical_requirements->lower(trim(p_type)) into rule from public.training_syllabus_settings limit 1;
 if rule->>'required'='false' then return jsonb_build_object('eligible',true,'reason','No medical required for this licence.');end if;
 accepted:=rule->case when p_instructing then 'instructorMedicalTypeIds' else 'acceptedMedicalTypeIds' end;
 if accepted is null or jsonb_typeof(accepted)<>'array' or jsonb_array_length(accepted)=0 then return jsonb_build_object('eligible',false,'reason',p_type||': medical requirements need configuration.');end if;
 if p_class2_allowed and lower(trim(p_type))='casa commercial pilot licence (cpl)' and not accepted ? 'casa-class-2' then
   accepted:=accepted||jsonb_build_array('casa-class-2');
 end if;
 select coalesce(s.date_of_birth,u.date_of_birth) into dob from public.users u left join public.students s on s.id=u.id where u.id=p_user;
 for r in select * from public.member_medicals where user_id=p_user and status in ('active','verified','legacy') and accepted ? type_id order by created_at desc loop
   if private.medical_effective_expiry(r,dob,p_at) is null then continue; end if;
   expiry:=private.medical_effective_expiry(r,dob,p_through);
   if expiry is null then continue; end if;
   return jsonb_build_object('eligible',true,'medicalId',r.id,'medicalType',r.medical_type,'effectiveExpiry',expiry,'reason',p_type||': accepted medical current.');
 end loop;
 return jsonb_build_object('eligible',false,'reason',p_type||': accepted medical missing, expired or missing required evidence.');
end $$;

revoke all on function private.assess_licence_medical_for_operation(uuid,text,date,date,boolean,boolean) from public,anon,authenticated;

create or replace function private.assess_licence_medical(p_user uuid,p_type text,p_at date,p_through date,p_instructing boolean default false) returns jsonb
language sql stable security definer set search_path=public,private as $$
  select private.assess_licence_medical_for_operation(p_user,p_type,p_at,p_through,p_instructing,false);
$$;


create or replace function private.assess_aircraft_licences_for_operation(p_user uuid,p_aircraft uuid,p_at date,p_through date,p_instructing boolean,p_private_reg text,p_medical_only boolean,p_class2_allowed boolean) returns jsonb
language plpgsql stable set search_path=public,private as $$
declare a public.aircraft%rowtype; all_types text[]; any_types text[]; kind text; result jsonb; results jsonb:='[]'; matched boolean; valid boolean; failure text;
begin
 if exists(select 1 from public.member_medicals where user_id=p_user and status='suspended') then return jsonb_build_object('eligible',false,'reason','Medical restriction requires staff review.');end if;
 select * into a from public.aircraft where id=p_aircraft;
 if not found then return jsonb_build_object('eligible',false,'reason','Aircraft not found.');end if;
 all_types:=coalesce(a.required_licence_all_types,'{}'); any_types:=coalesce(a.required_licence_types,'{}');
 -- Private aircraft have no fleet profile; infer their existing licence family from the required registration.
 if p_aircraft='00000000-0000-4000-8000-000000000001' then
   if p_private_reg ~ '^\d{2}[- ]\d{3,4}$' then all_types:=array['RAAus Pilot Certificate'];
   elsif p_private_reg ~* '^VH[- ]' then any_types:=array['CASA Recreational Pilot Licence (RPL)','CASA Private Pilot Licence (PPL)','CASA Commercial Pilot Licence (CPL)','CASA Air Transport Pilot Licence (ATPL)'];
   else return jsonb_build_object('eligible',false,'reason','Private aircraft registration needs staff review to identify its required licences.');end if;
 end if;
 if cardinality(all_types)=0 and cardinality(any_types)=0 then
   return jsonb_build_object('eligible',not p_medical_only,'reason','No licence requirements configured for this aircraft.');
 end if;
 foreach kind in array all_types loop
   valid:=p_medical_only or exists(select 1 from public.licences l where l.student_id=p_user and lower(trim(l.type))=lower(trim(kind)) and l.is_active and l.verification_status='verified' and (l.date_obtained is null or l.date_obtained<=p_at) and (l.expiry_date is null or l.expiry_date>=p_through));
   result:=case when valid then private.assess_licence_medical_for_operation(p_user,kind,p_at,p_through,p_instructing,p_class2_allowed) else jsonb_build_object('eligible',false,'reason',kind||': active verified licence required for the flight dates.') end;
   results:=results||jsonb_build_array(result||jsonb_build_object('licenceType',kind));
   if result->>'eligible'<>'true' then return result||jsonb_build_object('licences',results);end if;
 end loop;
 matched:=cardinality(any_types)=0;
 foreach kind in array any_types loop
   valid:=p_medical_only or exists(select 1 from public.licences l where l.student_id=p_user and lower(trim(l.type))=lower(trim(kind)) and l.is_active and l.verification_status='verified' and (l.date_obtained is null or l.date_obtained<=p_at) and (l.expiry_date is null or l.expiry_date>=p_through));
   result:=case when valid then private.assess_licence_medical_for_operation(p_user,kind,p_at,p_through,p_instructing,p_class2_allowed) else jsonb_build_object('eligible',false,'reason',kind||': active verified licence required for the flight dates.') end;
   results:=results||jsonb_build_array(result||jsonb_build_object('licenceType',kind));
   if result->>'eligible'='true' then matched:=true;exit;end if;
   if valid then failure:=result->>'reason';end if;
 end loop;
 return jsonb_build_object('eligible',matched,'reason',case when matched then 'Required licences and accepted medicals are valid for this flight.' else coalesce(failure,'A current verified licence with an accepted medical is required: '||array_to_string(any_types,', ')) end,'licences',results);
end $$;

revoke all on function private.assess_aircraft_licences_for_operation(uuid,uuid,date,date,boolean,text,boolean,boolean) from public,anon,authenticated;

create or replace function private.assess_aircraft_licences(p_user uuid,p_aircraft uuid,p_at date,p_through date,p_instructing boolean default false,p_private_reg text default null,p_medical_only boolean default false) returns jsonb
language sql stable security definer set search_path=public,private as $$
  select private.assess_aircraft_licences_for_operation(p_user,p_aircraft,p_at,p_through,p_instructing,p_private_reg,p_medical_only,false);
$$;

-- The explicit selection records the booking party's confirmation of the
-- operating conditions. If the fleet has a weight recorded, validate it too.
create or replace function private.casa_class2_booking_operation(b public.bookings) returns text
language sql stable set search_path=public,private as $$
  select b.medical_operation
  from public.aircraft a
  where a.id=b.aircraft_id
    and b.booking_kind='flight'
    and coalesce(b.booking_purpose,'standard')='standard'
    and not coalesce(b.is_guest_booking,false)
    and b.trial_flight_voucher_id is null
    and b.student_id is not null
    and upper(btrim(case when a.id='00000000-0000-4000-8000-000000000001'::uuid
      then b.private_aircraft_registration else a.registration end)) ~ '^VH[- ]'
    and (
      (b.medical_operation='casa_private_class2' and b.instructor_id is null)
      or (b.medical_operation='casa_dual_class2' and b.instructor_id is not null
        and b.instructor_id<>b.student_id
        and (nullif(a.max_weight,0) is null or (a.max_weight>0 and a.max_weight<8618)))
    );
$$;
revoke all on function private.casa_class2_booking_operation(public.bookings) from public,anon,authenticated;


create or replace function private.booking_licence_medical_results(b public.bookings,p_start timestamptz,p_end timestamptz) returns jsonb
language plpgsql stable security definer set search_path=public,private as $$
declare zone text; first_day date; last_day date; pilot jsonb; instructor jsonb; course_type text; course_result jsonb; operation text; dual_class2 boolean;
begin
 if b.booking_kind='ground' or b.aircraft_id is null then return jsonb_build_object('pilot',jsonb_build_object('eligible',true,'reason','No aircraft operation to assess.'));end if;
 select timezone into zone from public.organisation_settings limit 1;
 first_day:=(p_start at time zone coalesce(zone,'Australia/Sydney'))::date;
 last_day:=(p_end at time zone coalesce(zone,'Australia/Sydney'))::date;
 operation:=private.casa_class2_booking_operation(b);
 dual_class2:=coalesce(operation='casa_dual_class2'
   and (p_end at time zone 'Australia/Sydney')::date<=date '2027-05-31',false);
 if b.instructor_id is not null then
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
   pilot:=private.assess_aircraft_licences_for_operation(b.student_id,b.aircraft_id,first_day,last_day,false,b.private_aircraft_registration,false,coalesce(operation='casa_private_class2',false));
 end if;
 if exists(select 1 from public.member_medicals where user_id=b.student_id and status='suspended') then pilot:=jsonb_build_object('eligible',false,'reason','Medical restriction requires staff review.');end if;
 return jsonb_build_object('checkedAt',now(),'flightDate',first_day,'medicalOperation',operation,'pilot',pilot,'instructor',instructor);
end $$;



create or replace function private.assess_booking_medicals() returns trigger
language plpgsql security definer set search_path=public,private as $$
declare participant text;
begin
 new.medical_operation:=private.casa_class2_booking_operation(new);
 if tg_op='UPDATE' and (new.student_id,new.instructor_id,new.aircraft_id,new.start_time,new.end_time,new.private_aircraft_registration,new.status,new.booking_kind,new.is_guest_booking,new.deleted_at,new.booking_purpose,new.trial_flight_voucher_id,new.medical_operation) is not distinct from (old.student_id,old.instructor_id,old.aircraft_id,old.start_time,old.end_time,old.private_aircraft_registration,old.status,old.booking_kind,old.is_guest_booking,old.deleted_at,old.booking_purpose,old.trial_flight_voucher_id,old.medical_operation) then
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

select private.assert_function_permission_manifest();
