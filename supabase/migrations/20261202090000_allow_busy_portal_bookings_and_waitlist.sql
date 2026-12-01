-- Keep public availability searches strict. Busy is a warning for portal
-- booking writes and does not block promotion of existing waitlist requests.
comment on column public.instructor_absences.available_for_supervision is 'Busy with other work: portal bookings require warning confirmation, and ordinary rostered supervision remains available.';

CREATE OR REPLACE FUNCTION public.prevent_trial_voucher_booking_overlap()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_voucher public.trial_flight_vouchers%ROWTYPE;
  v_product public.trial_flight_voucher_products%ROWTYPE;
  v_aircraft public.aircraft%ROWTYPE;
  v_required_endorsement text;
BEGIN
  IF NEW.trial_flight_voucher_id IS NULL
    OR NEW.deleted_at IS NOT NULL
    OR NEW.status NOT IN ('confirmed', 'pending_approval')
  THEN
    RETURN NEW;
  END IF;

  IF NEW.start_time IS NULL
    OR NEW.end_time IS NULL
    OR NEW.end_time <= NEW.start_time
    OR NEW.aircraft_id IS NULL
    OR NEW.instructor_id IS NULL
  THEN
    RAISE EXCEPTION 'A valid aircraft, instructor, start time and end time are required for voucher bookings'
      USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('trial-voucher-aircraft:' || NEW.aircraft_id::text, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('trial-voucher-instructor:' || NEW.instructor_id::text, 0));

  SELECT *
  INTO v_voucher
  FROM public.trial_flight_vouchers
  WHERE id = NEW.trial_flight_voucher_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Voucher was not found'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_voucher.redeemed_by_user_id IS NOT NULL
    AND v_voucher.redeemed_by_user_id IS DISTINCT FROM NEW.student_id
  THEN
    RAISE EXCEPTION 'Voucher booking must belong to the voucher holder'
      USING ERRCODE = '23514';
  END IF;

  IF v_voucher.redeemed_by_user_id IS NULL
    AND COALESCE(NEW.is_guest_booking, false) IS NOT TRUE
  THEN
    RAISE EXCEPTION 'Unredeemed vouchers can only be linked to guest bookings'
      USING ERRCODE = '23514';
  END IF;

  SELECT *
  INTO v_product
  FROM public.trial_flight_voucher_products
  WHERE id = v_voucher.product_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Voucher product was not found'
      USING ERRCODE = 'P0002';
  END IF;

  IF coalesce(v_product.duration_minutes, 0) <= 0
    OR NEW.end_time <> NEW.start_time + ((v_product.duration_minutes + 30) * interval '1 minute')
  THEN
    RAISE EXCEPTION 'Voucher booking duration must match the voucher flight time plus 30 minutes'
      USING ERRCODE = '23514';
  END IF;

  -- Signed-in portal bookings confirm Busy warnings before saving. Public
  -- voucher checkout uses a service session and still requires a free slot.
  IF NOT private.instructor_roster_available_for_slot(
    NEW.instructor_id, NEW.start_time, NEW.end_time, auth.uid() IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Selected instructor is not available for that voucher booking time'
      USING ERRCODE = '23514';
  END IF;

  SELECT *
  INTO v_aircraft
  FROM public.aircraft
  WHERE id = NEW.aircraft_id;

  IF NOT FOUND OR v_aircraft.status <> 'serviceable' THEN
    RAISE EXCEPTION 'Selected aircraft is not available for this voucher'
      USING ERRCODE = '23514';
  END IF;

  IF coalesce(array_length(v_product.aircraft_ids, 1), 0) = 0
    OR NEW.aircraft_id <> ALL(v_product.aircraft_ids)
  THEN
    RAISE EXCEPTION 'Selected aircraft is not eligible for this voucher'
      USING ERRCODE = '23514';
  END IF;

  IF coalesce(array_length(v_product.instructor_ids, 1), 0) = 0
    OR NEW.instructor_id <> ALL(v_product.instructor_ids)
  THEN
    RAISE EXCEPTION 'Selected instructor is not eligible for this voucher'
      USING ERRCODE = '23514';
  END IF;

  v_required_endorsement := lower(trim(coalesce(v_aircraft.required_endorsement_type, '')));

  IF v_required_endorsement <> '' AND NOT EXISTS (
    SELECT 1
    FROM public.endorsements e
    WHERE e.student_id = NEW.instructor_id
      AND e.is_active IS NOT FALSE
      AND lower(trim(e.type)) = v_required_endorsement
      AND (e.expiry_date IS NULL OR e.expiry_date >= current_date)
  ) THEN
    RAISE EXCEPTION 'Selected instructor does not hold the required aircraft endorsement'
      USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.bookings b
    WHERE b.id IS DISTINCT FROM NEW.id
      AND b.deleted_at IS NULL
      AND b.status IN ('confirmed', 'pending_approval')
      AND tstzrange(b.start_time, b.end_time, '[)') && tstzrange(NEW.start_time, NEW.end_time, '[)')
      AND (
        b.aircraft_id = NEW.aircraft_id
        OR b.instructor_id = NEW.instructor_id
      )
  ) THEN
    RAISE EXCEPTION 'That time is no longer available'
      USING ERRCODE = '23P01';
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.promote_available_resource_waitlist()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  candidate record;
  v_lock_key text;
  v_has_blocker boolean;
  v_aircraft_unavailable boolean;
  v_instructor_unavailable boolean;
  v_promoted integer := 0;
  v_updated integer := 0;
begin
  for candidate in
    select
      booking.id,
      booking.aircraft_id,
      booking.instructor_id,
      booking.start_time,
      booking.end_time,
      booking.location_id
    from public.bookings booking
    where booking.deleted_at is null
      and coalesce(booking.has_conflict, false)
      and booking.waitlist_reason = 'resource_conflict'
      and booking.status in ('confirmed', 'pending_approval', 'pending_supervision')
      and booking.end_time > now()
    order by booking.created_at nulls last, booking.id
  loop
    -- Use the same stable resource locks as booking creation/update. Candidates
    -- sharing either resource therefore cannot be promoted concurrently.
    for v_lock_key in
      select distinct resource_key
      from (
        values
          (case when candidate.aircraft_id is not null and candidate.aircraft_id <> '00000000-0000-4000-8000-000000000001'::uuid then 'aircraft:' || candidate.aircraft_id::text end),
          (case when candidate.instructor_id is not null then 'instructor:' || candidate.instructor_id::text end)
      ) resources(resource_key)
      where resource_key is not null
      order by resource_key
    loop
      perform pg_advisory_xact_lock(hashtextextended(v_lock_key, 0));
    end loop;

    select exists (
      select 1
      from public.bookings blocker
      where blocker.id <> candidate.id
        and blocker.deleted_at is null
        and blocker.status in ('confirmed', 'pending_approval', 'pending_supervision')
        and coalesce(blocker.has_conflict, false) is false
        and blocker.start_time < candidate.end_time
        and blocker.end_time > candidate.start_time
        and (
          (candidate.aircraft_id is not null and candidate.aircraft_id <> '00000000-0000-4000-8000-000000000001'::uuid and blocker.aircraft_id = candidate.aircraft_id)
          or (candidate.instructor_id is not null and blocker.instructor_id = candidate.instructor_id)
        )
    ) into v_has_blocker;

    select exists (
      select 1
      from public.aircraft aircraft
      where aircraft.id = candidate.aircraft_id
        and (
          aircraft.status <> 'serviceable'
          or coalesce(aircraft.is_archived, false)
          or coalesce(aircraft.maintenance_grounded, false)
          or aircraft.auto_grounded_until > now()
        )
    ) into v_aircraft_unavailable;

    v_instructor_unavailable := candidate.instructor_id is not null
      -- The booking was already requested. Busy does not prevent a pending
      -- resource request from being restored once the conflicting booking clears.
      and not private.supervisor_available_at_location_for_slot(
        candidate.instructor_id,
        candidate.start_time,
        candidate.end_time,
        candidate.location_id
      );

    if not v_has_blocker
       and not coalesce(v_aircraft_unavailable, false)
       and not coalesce(v_instructor_unavailable, false) then
      update public.bookings booking
      set has_conflict = false,
          waitlist_reason = null,
          updated_at = now()
      where booking.id = candidate.id
        and booking.deleted_at is null
        and coalesce(booking.has_conflict, false)
        and booking.waitlist_reason = 'resource_conflict';

      get diagnostics v_updated = row_count;
      v_promoted := v_promoted + v_updated;
    end if;
  end loop;

  return v_promoted;
end;
$function$;

select private.assert_function_permission_manifest();
