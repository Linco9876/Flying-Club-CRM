create function public.preview_flight_booking(
  p_aircraft_id uuid,
  p_pilot_id uuid,
  p_instructor_id uuid,
  p_start timestamptz,
  p_end timestamptz
) returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, public
as $$
declare
  caller_id uuid := auth.uid();
  staff boolean := public.current_user_has_staff_role();
  booking public.bookings;
  aircraft public.aircraft;
  portal_settings public.portal_ux_settings;
  credential_check jsonb;
  membership_check jsonb;
  pilot_reason text;
  flight_date date;
  held_endorsements text[];
  student_only boolean;
  awaiting_approval boolean;
begin
  if caller_id is null or p_pilot_id is null or not coalesce(public.current_user_has_full_portal_access(), false)
    or (not coalesce(staff, false) and p_pilot_id <> caller_id) then
    raise exception 'Booking eligibility can only be checked for your account or by staff' using errcode = '42501';
  end if;
  if p_start is null or p_end is null or p_end <= p_start then
    return jsonb_build_object('state', 'unknown', 'message', 'Choose a valid start and end time.');
  end if;
  if not staff then
    select * into portal_settings from public.portal_ux_settings limit 1;
    if portal_settings.allow_self_booking = false then
      return jsonb_build_object('state', 'blocked', 'message', 'Online self-booking is unavailable. Contact the club to book.');
    end if;
    if p_start > now() + make_interval(days => portal_settings.max_advance_booking_days) then
      return jsonb_build_object('state', 'blocked', 'message', format('Choose a time within the next %s days.', portal_settings.max_advance_booking_days));
    end if;
  end if;

  select * into aircraft from public.aircraft where id = p_aircraft_id;
  if not found or coalesce(aircraft.is_archived, false)
    or p_aircraft_id = '00000000-0000-4000-8000-000000000001'::uuid then
    return jsonb_build_object('state', 'unknown', 'message', 'Pick a club aircraft to check eligibility.');
  end if;
  if aircraft.status <> 'serviceable' then
    return jsonb_build_object('state', 'blocked', 'message', 'This aircraft is currently unserviceable.');
  end if;
  with roles as (
    select role from public.user_roles where user_id = caller_id
    union
    select role from public.users where id = caller_id
  )
  select coalesce(bool_or(role = 'student'), false)
    and not coalesce(bool_or(role in ('pilot', 'instructor', 'senior_instructor', 'admin', 'cfi')), false)
  into student_only from roles;
  if student_only and p_instructor_id is null then
    return jsonb_build_object('state', 'blocked', 'message', 'Choose an instructor to book a training flight.', 'action', 'instructor');
  end if;
  if p_instructor_id is not null and not exists (
    select 1 from public.users u where u.id = p_instructor_id and coalesce(u.is_active, true)
      and (u.role in ('instructor', 'senior_instructor', 'cfi') or exists (
        select 1 from public.user_roles r where r.user_id = u.id and r.role in ('instructor', 'senior_instructor', 'cfi')
      ))
  ) then
    return jsonb_build_object('state', 'blocked', 'action', 'instructor', 'message', 'Choose an active flight instructor.');
  end if;

  booking.booking_kind := 'flight';
  booking.student_id := p_pilot_id;
  booking.aircraft_id := p_aircraft_id;
  booking.instructor_id := p_instructor_id;
  credential_check := private.booking_licence_medical_results(booking, p_start, p_end);
  if credential_check->'pilot'->>'eligible' = 'false' then
    pilot_reason := credential_check->'pilot'->>'reason';
    if pilot_reason like 'A current verified licence with an accepted medical is required:%' then
      pilot_reason := replace(pilot_reason, 'A current verified licence with an accepted medical is required:', 'A current verified licence is required:');
    end if;
    return jsonb_build_object(
      'state', 'blocked', 'message', pilot_reason,
      'action', case when pilot_reason ilike '%medical%' or pilot_reason ilike '%declaration%' then 'medical' else 'licence' end
    );
  end if;
  if credential_check->'instructor'->>'eligible' = 'false' then
    return jsonb_build_object('state', 'blocked', 'action', 'instructor', 'message',
      case when staff or p_instructor_id = caller_id then 'Instructor: ' || (credential_check->'instructor'->>'reason')
      else 'This instructor cannot be booked for this aircraft and time. Choose another instructor or contact the club.' end
    );
  end if;

  if p_instructor_id is null then
    flight_date := (credential_check->>'flightDate')::date;
    select array(
      select lower(btrim(e.type)) from public.endorsements e
      where e.student_id = p_pilot_id and e.is_active
        and (e.expiry_date is null or e.expiry_date >= flight_date)
    ) into held_endorsements;
    if exists (
      select 1 from unnest(aircraft.required_endorsement_all_types) kind
      where not lower(btrim(kind)) = any(held_endorsements)
    ) or (cardinality(aircraft.required_endorsement_types) > 0 and not exists (
      select 1 from unnest(aircraft.required_endorsement_types) kind
      where lower(btrim(kind)) = any(held_endorsements)
    )) then
      return jsonb_build_object('state', 'blocked', 'action', 'endorsement', 'message', 'A required aircraft endorsement is missing or expired for the selected date.');
    end if;
  end if;

  membership_check := public.assess_member_booking_eligibility(p_pilot_id, p_start, false, true);
  if membership_check->>'blocked' = 'true' or membership_check->>'requiresStaffOverride' = 'true' then
    return jsonb_build_object(
      'state', case when membership_check->>'blocked' = 'true' then 'blocked' else 'warning' end,
      'action', 'membership',
      'message', case when staff then membership_check->>'message' else 'BFC membership needs attention before you can book this aircraft.' end
    );
  end if;

  if private.aircraft_downtime_label(p_aircraft_id, p_start, p_end) is not null then
    return jsonb_build_object('state', 'blocked', 'message', 'This aircraft is unavailable at the selected time.');
  end if;

  awaiting_approval := student_only or (
    p_instructor_id is null and coalesce((select require_instructor_approval from public.booking_rules_settings limit 1), false)
  );
  return jsonb_build_object(
    'state', case when awaiting_approval then 'approval' else 'ready' end,
    'message', case when awaiting_approval then 'This booking will reserve the slot while it awaits approval.'
                   else 'Aircraft eligibility checks passed for the details selected.' end
  );
end;
$$;

-- The existing dual search remains the entry point for instructor bookings.
-- This variant checks aircraft and pilot availability without requiring an instructor.
create function public.find_next_solo_slots(
  p_after timestamptz,
  p_duration_minutes integer,
  p_aircraft_id uuid,
  p_location_id uuid,
  p_search_days integer
) returns table (
  slot_start timestamptz,
  slot_end timestamptz,
  aircraft_id uuid,
  aircraft_registration text,
  aircraft_description text,
  location_id uuid,
  location_name text
)
language plpgsql stable security definer
set search_path = pg_catalog, public
as $$
declare
  caller_id uuid := auth.uid();
  club_zone text := coalesce((select timezone from public.organisation_settings limit 1), 'Australia/Sydney');
  first_day date := (p_after at time zone club_zone)::date;
  duration interval := make_interval(mins => p_duration_minutes);
  available_location record;
  aircraft public.aircraft;
  latest_start timestamptz;
  portal_settings public.portal_ux_settings;
  day_offset integer;
  local_start timestamp;
  checked_at timestamptz;
  day_preview jsonb;
  emitted integer := 0;
begin
  if caller_id is null or not coalesce(public.current_user_has_full_portal_access(), false) then
    raise exception 'Portal access is required' using errcode = '42501';
  end if;
  if p_after is null or p_duration_minutes is null or p_search_days is null
    or p_duration_minutes not between 15 and 480 or p_search_days not between 1 and 30 then
    raise exception 'Choose a valid search date and duration';
  end if;
  select * into portal_settings from public.portal_ux_settings limit 1;
  if portal_settings.allow_self_booking = false and not public.current_user_has_staff_role() then return; end if;
  latest_start := now() + make_interval(days => coalesce(portal_settings.max_advance_booking_days, 30));
  select l.id, l.name into available_location
  from public.duty_clock_locations l
  where l.is_active and (p_location_id is null or l.id = p_location_id)
  order by l.is_primary desc, l.name limit 1;
  if not found then return; end if;
  select * into aircraft from public.aircraft where id = p_aircraft_id and status = 'serviceable'
    and not coalesce(is_archived, false)
    and id <> '00000000-0000-4000-8000-000000000001'::uuid;
  if not found then return; end if;

  for day_offset in 0..p_search_days - 1 loop
    checked_at := ((first_day + day_offset) + time '00:00') at time zone club_zone;
    -- Use a short point-in-time check outside operating hours so a morning
    -- downtime does not suppress otherwise eligible slots later in the day.
    day_preview := public.preview_flight_booking(aircraft.id, caller_id, null, checked_at, checked_at + interval '1 second');
    if day_preview->>'state' = 'blocked' and day_preview ? 'action' then continue; end if;
    for local_start in
      select slot from generate_series(
        (first_day + day_offset) + time '06:00',
        (first_day + day_offset) + time '20:00' - duration,
        interval '15 minutes'
      ) slot
    loop
      slot_start := local_start at time zone club_zone;
      slot_end := (local_start + duration) at time zone club_zone;
      if slot_start < greatest(p_after, now()) then continue; end if;
      if slot_start > latest_start and not public.current_user_has_staff_role() then return; end if;
      if private.aircraft_downtime_label(aircraft.id, slot_start, slot_end) is not null then continue; end if;
      if exists (
        select 1 from public.bookings b
        where b.deleted_at is null and b.status not in ('cancelled', 'no-show')
          and (b.aircraft_id = aircraft.id or b.student_id = caller_id)
          and b.start_time < slot_end and b.end_time > slot_start
      ) then continue; end if;
      aircraft_id := aircraft.id;
      aircraft_registration := aircraft.registration;
      aircraft_description := concat_ws(' ', aircraft.make, aircraft.model);
      location_id := available_location.id;
      location_name := available_location.name;
      return next;
      emitted := emitted + 1;
      if emitted >= 10 then return; end if;
    end loop;
  end loop;
end;
$$;

revoke all on function public.preview_flight_booking(uuid,uuid,uuid,timestamptz,timestamptz) from public, anon;
revoke all on function public.find_next_solo_slots(timestamptz,integer,uuid,uuid,integer) from public, anon;
grant execute on function public.preview_flight_booking(uuid,uuid,uuid,timestamptz,timestamptz) to authenticated, service_role;
grant execute on function public.find_next_solo_slots(timestamptz,integer,uuid,uuid,integer) to authenticated, service_role;

insert into private.function_permission_manifest
  (signature, function_name, classification, allowed_roles, security_definer, fixed_search_path, rationale, reviewed_at)
values
  ('public.preview_flight_booking(p_aircraft_id uuid, p_pilot_id uuid, p_instructor_id uuid, p_start timestamp with time zone, p_end timestamp with time zone)',
   'preview_flight_booking', 'authenticated_self_service', array['authenticated','service_role'], true, true,
   'Own or staff-authorised booking eligibility. Other instructor credential details are concealed from members.', current_date),
  ('public.find_next_solo_slots(p_after timestamp with time zone, p_duration_minutes integer, p_aircraft_id uuid, p_location_id uuid, p_search_days integer)',
   'find_next_solo_slots', 'authenticated_self_service', array['authenticated','service_role'], true, true,
   'Bounded availability search for the authenticated pilot and selected club aircraft.', current_date);

select private.assert_function_permission_manifest();
