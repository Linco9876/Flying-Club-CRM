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

select private.assert_function_permission_manifest();
