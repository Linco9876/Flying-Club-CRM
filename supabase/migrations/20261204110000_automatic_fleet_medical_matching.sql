-- Determine medical eligibility from the aircraft, licence and booked operation.

-- Make the recognised records available for upload on existing installations.
update public.training_syllabus_settings
set medical_types = medical_types || coalesce((
  select jsonb_agg(definition order by definition->>'id')
  from jsonb_array_elements('[
    {"id":"casa-rampc","name":"CASA RAMPC","validityMode":"expiry_date","isActive":true,"acceptedOperations":["raaus_pilot","casa_private"]},
    {"id":"raaus-pilot-medical-med001","name":"RAAus Pilot Medical (MED001)","validityMode":"expiry_date","isActive":true,"acceptedOperations":["raaus_pilot"]}
  ]'::jsonb) as d(definition)
  where not exists (
    select 1 from jsonb_array_elements(medical_types) as m(medical)
    where medical->>'id'=definition->>'id' or lower(medical->>'name')=lower(definition->>'name')
  )
),'[]'::jsonb)
where jsonb_typeof(medical_types)='array';

create or replace function private.medical_operation_defaults(p_name text) returns text[]
language sql immutable set search_path=public as $$
  select case lower(btrim(p_name))
    when 'casa class 1' then array['raaus_pilot','raaus_instructor','casa_private','casa_class1']
    when 'casa class 2' then array['raaus_pilot','raaus_instructor','casa_private']
    when 'casa basic class 2' then array['raaus_pilot','casa_private']
    when 'casa rampc' then array['raaus_pilot','casa_private']
    when 'casa class 5' then array['casa_private']
    when 'raaus instructor medical (med003)' then array['raaus_pilot','raaus_instructor']
    when 'raaus pilot medical (med001)' then array['raaus_pilot']
    when 'raaus medical declaration' then array['raaus_pilot']
    when 'driver licence medical' then array['raaus_pilot']
    else array[]::text[]
  end;
$$;

create or replace function private.assess_licence_medical_for_operation(p_user uuid,p_type text,p_at date,p_through date,p_instructing boolean,p_class2_allowed boolean,p_restricted_casa_types text[]) returns jsonb
language plpgsql stable set search_path=public,private as $$
declare rule jsonb; accepted jsonb;
 licence_key text:=lower(trim(p_type));
 restricted_types constant text[]:=array['casa-basic-class-2','casa-class-5','casa-rampc']; r public.member_medicals%rowtype; dob date; expiry date;
begin
 if p_at is null or p_through is null or p_through<p_at then return jsonb_build_object('eligible',false,'reason','Valid flight dates are required.');end if;
 if exists(select 1 from public.member_medicals where user_id=p_user and status='suspended') then return jsonb_build_object('eligible',false,'reason','Medical restriction requires staff review.');end if;
 select licence_medical_requirements->lower(trim(p_type)) into rule from public.training_syllabus_settings limit 1;
 if rule->>'required'='false' then return jsonb_build_object('eligible',true,'reason','No medical required for this licence.');end if;
 accepted:=rule->case when p_instructing then 'instructorMedicalTypeIds' else 'acceptedMedicalTypeIds' end;
 if accepted is null or jsonb_typeof(accepted)<>'array' or jsonb_array_length(accepted)=0 then return jsonb_build_object('eligible',false,'reason',p_type||': medical requirements need configuration.');end if;
 -- Class 3 is an air traffic controller certificate.
 accepted:=accepted-'casa-class-3';
 if licence_key='raaus pilot certificate' then
   accepted:=accepted-'casa-class-5';
   if p_instructing then
     accepted:=accepted-array['casa-basic-class-2','casa-rampc','raaus-medical-declaration','raaus-pilot-medical-med001','driver-licence-medical'];
   else
     accepted:=accepted||to_jsonb(array['casa-basic-class-2','casa-rampc','raaus-pilot-medical-med001','driver-licence-medical']);
   end if;
 elsif licence_key like 'casa %' then
   select coalesce(jsonb_agg(type_id),'[]'::jsonb) into accepted
     from jsonb_array_elements_text(accepted) as t(type_id)
     where type_id not like 'raaus-%' and type_id<>'driver-licence-medical';
   if licence_key in ('casa commercial pilot licence (cpl)','casa air transport pilot licence (atpl)') then
     accepted:=accepted-restricted_types-'casa-class-2';
     if p_class2_allowed then accepted:=accepted||jsonb_build_array('casa-class-2');end if;
   elsif p_instructing then
     accepted:=accepted-restricted_types;
   elsif licence_key in ('casa recreational pilot licence (rpl)','casa private pilot licence (ppl)') then
     accepted:=(accepted-restricted_types)||to_jsonb(coalesce(p_restricted_casa_types,restricted_types));
   end if;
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

revoke all on function private.assess_licence_medical_for_operation(uuid,text,date,date,boolean,boolean,text[]) from public,anon,authenticated;

create or replace function private.assess_licence_medical_for_operation(p_user uuid,p_type text,p_at date,p_through date,p_instructing boolean,p_class2_allowed boolean) returns jsonb
language sql stable set search_path=public,private as $$
  select private.assess_licence_medical_for_operation(p_user,p_type,p_at,p_through,p_instructing,p_class2_allowed,null);
$$;

create or replace function private.assess_aircraft_licences_for_operation(p_user uuid,p_aircraft uuid,p_at date,p_through date,p_instructing boolean,p_private_reg text,p_medical_only boolean,p_class2_allowed boolean,p_restricted_casa_types text[]) returns jsonb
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
   result:=case when valid then private.assess_licence_medical_for_operation(p_user,kind,p_at,p_through,p_instructing,p_class2_allowed,p_restricted_casa_types) else jsonb_build_object('eligible',false,'reason',kind||': active verified licence required for the flight dates.') end;
   results:=results||jsonb_build_array(result||jsonb_build_object('licenceType',kind));
   if result->>'eligible'<>'true' then return result||jsonb_build_object('licences',results);end if;
 end loop;
 matched:=cardinality(any_types)=0;
 foreach kind in array any_types loop
   valid:=p_medical_only or exists(select 1 from public.licences l where l.student_id=p_user and lower(trim(l.type))=lower(trim(kind)) and l.is_active and l.verification_status='verified' and (l.date_obtained is null or l.date_obtained<=p_at) and (l.expiry_date is null or l.expiry_date>=p_through));
   result:=case when valid then private.assess_licence_medical_for_operation(p_user,kind,p_at,p_through,p_instructing,p_class2_allowed,p_restricted_casa_types) else jsonb_build_object('eligible',false,'reason',kind||': active verified licence required for the flight dates.') end;
   results:=results||jsonb_build_array(result||jsonb_build_object('licenceType',kind));
   if result->>'eligible'='true' then matched:=true;exit;end if;
   if valid then failure:=result->>'reason';end if;
 end loop;
 return jsonb_build_object('eligible',matched,'reason',case when matched then 'Required licences and accepted medicals are valid for this flight.' else coalesce(failure,'A current verified licence with an accepted medical is required: '||array_to_string(any_types,', ')) end,'licences',results);
end $$;

revoke all on function private.assess_aircraft_licences_for_operation(uuid,uuid,date,date,boolean,text,boolean,boolean,text[]) from public,anon,authenticated;

create or replace function private.assess_aircraft_licences_for_operation(p_user uuid,p_aircraft uuid,p_at date,p_through date,p_instructing boolean,p_private_reg text,p_medical_only boolean,p_class2_allowed boolean) returns jsonb
language sql stable set search_path=public,private as $$
  select private.assess_aircraft_licences_for_operation(p_user,p_aircraft,p_at,p_through,p_instructing,p_private_reg,p_medical_only,p_class2_allowed,null);
$$;

create or replace function private.casa_class2_booking_operation(b public.bookings) returns text
language sql stable set search_path=public,private as $$
  select case when b.instructor_id is null then 'casa_private_class2' else 'casa_dual_class2' end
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
      b.instructor_id is null
      or (b.instructor_id<>b.student_id
        and (nullif(a.max_weight,0) is null or (a.max_weight>0 and a.max_weight<8618)))
    );
$$;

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

-- Check the entire series before the client starts saving individual bookings.
-- Return only whether it qualifies, without exposing anyone's medical records.
create or replace function public.check_aircraft_series_medicals(
  p_aircraft_id uuid,
  p_student_id uuid,
  p_instructor_id uuid,
  p_starts timestamptz[],
  p_duration_seconds integer,
  p_private_aircraft_registration text
) returns boolean
language plpgsql stable security definer set search_path=public,private as $$
declare
  b public.bookings%rowtype;
  flight_start timestamptz;
  assessment jsonb;
begin
  if not coalesce(public.current_user_has_staff_role()
      or (public.current_user_has_full_portal_access() and auth.uid()=p_student_id), false) then
    raise exception 'Booking medical check access denied' using errcode='42501';
  end if;
  if p_starts is null or cardinality(p_starts) not between 2 and 52
      or p_duration_seconds is null or p_duration_seconds<=0
      or not exists (select 1 from public.aircraft where id=p_aircraft_id) then
    return false;
  end if;
  if p_instructor_id is not null and not public.current_user_has_staff_role()
      and not exists (
        select 1 from public.users u
        where u.id=p_instructor_id and (
          u.role::text in ('instructor','senior_instructor','cfi')
          or exists (select 1 from public.user_roles r where r.user_id=u.id
            and r.role::text in ('instructor','senior_instructor','cfi'))
        )
      ) then
    return false;
  end if;
  b.aircraft_id:=p_aircraft_id;
  b.student_id:=p_student_id;
  b.instructor_id:=p_instructor_id;
  b.private_aircraft_registration:=p_private_aircraft_registration;
  b.booking_kind:='flight';
  b.booking_purpose:='standard';

  foreach flight_start in array p_starts loop
    if flight_start is null or not isfinite(flight_start) then return false; end if;
    if flight_start < now() then continue; end if;
    assessment:=private.booking_licence_medical_results(
      b, flight_start, flight_start + make_interval(secs=>p_duration_seconds)
    );
    if assessment->'pilot'->>'eligible'='false' or assessment->'instructor'->>'eligible'='false' then
      return false;
    end if;
  end loop;
  return true;
end;
$$;

revoke all on function public.check_aircraft_series_medicals(uuid,uuid,uuid,timestamptz[],integer,text) from public,anon;
grant execute on function public.check_aircraft_series_medicals(uuid,uuid,uuid,timestamptz[],integer,text) to authenticated,service_role;
insert into private.function_permission_manifest(signature,function_name,classification,allowed_roles,security_definer,fixed_search_path,rationale,reviewed_at)
values ('public.check_aircraft_series_medicals(p_aircraft_id uuid, p_student_id uuid, p_instructor_id uuid, p_starts timestamp with time zone[], p_duration_seconds integer, p_private_aircraft_registration text)',
  'check_aircraft_series_medicals','authenticated_self_service',array['authenticated','service_role'],true,true,
  'Staff or the booking member can validate the complete flight series. Only the overall eligibility result is returned.',date '2026-12-04');

select private.assert_function_permission_manifest();
