-- Standard VH-BIU member bookings select the applicable Class 2 pathway automatically.
-- Licence, medical validity, weight and exemption-date checks remain in the booking assessment.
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
      (b.instructor_id is null
        and (upper(btrim(a.registration))='VH-BIU' or b.medical_operation='casa_private_class2'))
      or (b.instructor_id is not null and b.instructor_id<>b.student_id
        and (upper(btrim(a.registration))='VH-BIU' or b.medical_operation='casa_dual_class2')
        and (nullif(a.max_weight,0) is null or (a.max_weight>0 and a.max_weight<8618)))
    );
$$;

-- Check the entire series before the client starts saving individual bookings.
-- Return only whether it qualifies, without exposing anyone's medical records.
create or replace function public.check_vh_biu_series_medicals(
  p_aircraft_id uuid,
  p_student_id uuid,
  p_instructor_id uuid,
  p_starts timestamptz[],
  p_duration_seconds integer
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
      or not exists (select 1 from public.aircraft where id=p_aircraft_id and upper(btrim(registration))='VH-BIU') then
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

revoke all on function public.check_vh_biu_series_medicals(uuid,uuid,uuid,timestamptz[],integer) from public,anon;
grant execute on function public.check_vh_biu_series_medicals(uuid,uuid,uuid,timestamptz[],integer) to authenticated,service_role;
insert into private.function_permission_manifest(signature,function_name,classification,allowed_roles,security_definer,fixed_search_path,rationale,reviewed_at)
values ('public.check_vh_biu_series_medicals(p_aircraft_id uuid, p_student_id uuid, p_instructor_id uuid, p_starts timestamp with time zone[], p_duration_seconds integer)',
  'check_vh_biu_series_medicals','authenticated_self_service',array['authenticated','service_role'],true,true,
  'Staff or the booking member can validate the complete VH-BIU series. Only the overall eligibility result is returned.',date '2026-12-04');

select private.assert_function_permission_manifest();
