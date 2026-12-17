create or replace function private.casa_class2_booking_operation(b public.bookings)
returns text
language sql stable set search_path=public,private as $$
  select case when b.instructor_id is null then 'casa_private_class2' else 'casa_dual_class2' end
  from public.aircraft a
  where a.id=b.aircraft_id
    and b.booking_kind='flight'
    and b.trial_flight_voucher_id is null
    and upper(btrim(case when a.id='00000000-0000-4000-8000-000000000001'::uuid
      then b.private_aircraft_registration else a.registration end)) ~ '^VH[- ]'
    and (
      (coalesce(b.booking_purpose,'standard')='standard'
        and not coalesce(b.is_guest_booking,false)
        and b.student_id is not null)
      or (
        b.instructor_id is not null
        and a.id<>'00000000-0000-4000-8000-000000000001'::uuid
        and (
          -- The Visitor workflow treats a club instructor assignment as dual.
          -- 'standard' is the default before the visitor contact trigger runs.
          (coalesce(b.is_guest_booking,false)
            and coalesce(b.booking_purpose,'standard') in ('standard','casual_flight'))
          -- Preserve the classification for bookings saved with the explicit purpose.
          or (b.booking_purpose='visitor_instruction'
            and (coalesce(b.is_guest_booking,false) or b.student_id is not null))
        )
      )
    )
    and (
      b.instructor_id is null
      or (b.instructor_id is distinct from b.student_id
        and (nullif(a.max_weight,0) is null or (a.max_weight>0 and a.max_weight<8618)))
    );
$$;
