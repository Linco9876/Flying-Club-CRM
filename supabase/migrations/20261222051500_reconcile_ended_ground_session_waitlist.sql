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
      and booking.has_conflict
      and booking.waitlist_reason = 'resource_conflict'
      and booking.status in ('confirmed', 'pending_approval', 'pending_supervision')
      and (
        booking.end_time > now()
        -- Ended ground sessions still need a conflict-free booking to be logged.
        or (booking.booking_kind = 'ground' and booking.ground_session_logged is not true)
      )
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
    ) or private.aircraft_downtime_label(candidate.aircraft_id, candidate.start_time, candidate.end_time) is not null
    into v_aircraft_unavailable;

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

COMMENT ON FUNCTION public.promote_available_resource_waitlist() IS
  'Rechecks resource waitlists for current bookings and ended unlogged ground sessions, in request order.';

SELECT private.assert_function_permission_manifest();

-- Clear any eligible flags left behind before the new rule was in place.
SELECT public.promote_available_resource_waitlist();
