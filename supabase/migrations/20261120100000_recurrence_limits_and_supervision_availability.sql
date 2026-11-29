alter table public.booking_rules_settings add column max_recurrence_occurrences integer not null default 12 check (max_recurrence_occurrences between 2 and 52);
comment on column public.booking_rules_settings.max_recurrence_occurrences is 'Maximum total occurrences in a new booking or temporary availability series, including the original.';
CREATE OR REPLACE FUNCTION public.assign_booking_supervisor(p_booking_id uuid, p_supervisor_id uuid, p_duty_override_reason text, p_availability_override_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_actor_id uuid := auth.uid();
  v_booking public.bookings%rowtype;
  v_previous_supervisor_id uuid;
  v_previous_supervision_status text;
  v_requirement public.instructor_supervision_requirements%rowtype;
  v_preflight_minutes integer := 30;
  v_postflight_minutes integer := 30;
  v_activity_type text;
  v_covered_start timestamptz;
  v_covered_end timestamptz;
  v_supervisor_name text;
  v_assessment jsonb;
  v_roster_available boolean;
  v_availability_reason text := nullif(btrim(p_availability_override_reason), '');
  v_override_reason text := nullif(btrim(p_duty_override_reason), '');
begin
  if v_actor_id is null then
    raise exception 'Sign in again before allocating supervision';
  end if;
  if not public.current_user_is_cfi() then
    raise exception 'CFI / DCFI authority is required to allocate a supervisor';
  end if;
  if p_supervisor_id is null then
    raise exception 'Select an authorised supervisor';
  end if;

  select booking.*
  into v_booking
  from public.bookings booking
  where booking.id = p_booking_id
  for update;

  if not found then
    raise exception 'Booking not found';
  end if;
  if v_booking.deleted_at is not null
    or v_booking.status in ('cancelled', 'no-show', 'completed')
  then
    raise exception 'Only an open booking can receive a supervisor allocation';
  end if;
  if v_booking.end_time <= now() and coalesce(length(v_availability_reason),0) < 10 then
    raise exception 'Record who actually supervised this past booking and why the availability override is needed (at least 10 characters)';
  end if;
  if v_booking.instructor_id is null then
    raise exception 'This booking does not have an instructor who requires supervision';
  end if;
  if p_supervisor_id = v_booking.instructor_id then
    raise exception 'The booking instructor cannot supervise themselves';
  end if;
  if not v_booking.supervision_required
    or v_booking.supervision_status not in ('pending', 'assigned', 'acknowledged')
  then
    raise exception 'This booking no longer needs a supervisor allocation';
  end if;
  if exists (
    select 1 from public.flight_logs flight_log
    where flight_log.booking_id = v_booking.id
  ) or exists (
    select 1 from public.ground_session_logs ground_log
    where ground_log.booking_id = v_booking.id
  ) then
    raise exception 'A logged activity cannot receive a new supervisor allocation';
  end if;
  if not exists (
    select 1
    from public.users portal_user
    where portal_user.id = p_supervisor_id
      and coalesce(portal_user.is_active, true)
  ) then
    raise exception 'The selected supervisor is not an active portal user';
  end if;

  v_previous_supervisor_id := v_booking.supervising_instructor_id;
  v_previous_supervision_status := v_booking.supervision_status;

  if v_previous_supervisor_id = p_supervisor_id then
    select portal_user.name
    into v_supervisor_name
    from public.users portal_user
    where portal_user.id = p_supervisor_id;

    return jsonb_build_object(
      'bookingId', v_booking.id,
      'supervisingInstructorId', p_supervisor_id,
      'supervisingInstructorName', coalesce(v_supervisor_name, 'Senior instructor'),
      'supervisionStatus', v_booking.supervision_status,
      'bookingStatus', v_booking.status
    );
  end if;

  v_activity_type := case
    when coalesce(v_booking.booking_kind, 'flight') = 'ground' then 'ground'
    else 'flight'
  end;

  select requirement.*
  into v_requirement
  from public.instructor_supervision_requirements requirement
  where requirement.instructor_id = v_booking.instructor_id
    and requirement.effective_from <= (
      v_booking.start_time at time zone 'Australia/Sydney'
    )::date
    and (
      requirement.effective_to is null
      or requirement.effective_to >= (
        v_booking.end_time at time zone 'Australia/Sydney'
      )::date
    )
  limit 1;

  if found then
    v_preflight_minutes := greatest(0, coalesce(v_requirement.preflight_minutes, 30));
    v_postflight_minutes := greatest(0, coalesce(v_requirement.postflight_minutes, 30));
  end if;

  v_covered_start := v_booking.start_time
    - make_interval(mins => v_preflight_minutes);
  v_covered_end := v_booking.end_time
    + make_interval(mins => v_postflight_minutes);

  if not exists (select 1 from public.senior_instructor_authorisations a where a.instructor_id=p_supervisor_id and a.is_active and a.effective_from <= (v_covered_start at time zone 'Australia/Sydney')::date) then
    raise exception 'The supervision authorisation had not started for this booking';
  end if;

  v_roster_available := public.supervisor_roster_available_for_slot(p_supervisor_id,v_booking.start_time,v_booking.end_time);
  if not v_roster_available and coalesce(length(v_availability_reason),0)<10 then
    raise exception 'The supervisor is off duty or outside rostered hours. Record an availability override reason (at least 10 characters) to continue.';
  end if;

  v_assessment := private.supervision_slot_assessment(
    p_supervisor_id,v_booking.instructor_id,v_covered_start,v_covered_end,
    coalesce(v_booking.location,'Bendigo'),v_activity_type,v_booking.id);
  if v_assessment->>'allowed' is distinct from 'true' then
    if v_assessment->>'canOverrideDuty' is distinct from 'true' or v_override_reason is null then
      raise exception using
        message = (select string_agg(reason, ' ') from jsonb_array_elements_text(v_assessment->'reasons') reason),
        detail = (v_assessment || jsonb_build_object('code','SUPERVISION_BLOCKED'))::text;
    end if;
  else
    v_override_reason := null;
  end if;

  update public.booking_supervision_commitments commitment
  set status = 'invalidated',
      ended_at = clock_timestamp(),
      ended_by = v_actor_id,
      end_reason = case
        when v_previous_supervisor_id is null then 'Replaced by a CFI supervisor allocation'
        else 'Reassigned to another supervisor by a CFI / DCFI'
      end,
      updated_at = clock_timestamp()
  where commitment.booking_id = v_booking.id
    and commitment.status = 'accepted';

  insert into public.booking_supervision_commitments (
    booking_id,
    supervising_instructor_id,
    booking_instructor_id,
    covered_start,
    covered_end,
    booking_location,
    activity_type,
    metadata
  ) values (
    v_booking.id,
    p_supervisor_id,
    v_booking.instructor_id,
    v_covered_start,
    v_covered_end,
    coalesce(v_booking.location, 'Bendigo'),
    v_activity_type,
    jsonb_build_object(
      'bookingStart', v_booking.start_time,
      'bookingEnd', v_booking.end_time,
      'source', 'calendar_supervision_layer',
      'allocationMode', case
        when v_previous_supervisor_id is null then 'cfi_assigned'
        else 'cfi_reassigned'
      end,
      'assignedByCfi', v_actor_id,
      'previousSupervisorId', v_previous_supervisor_id,
      'rosterAvailabilityOverridden', not v_roster_available,
      'availabilityOverrideReason', v_availability_reason,
      'retrospectiveAllocation', v_booking.end_time <= now(),
      'dutyOverrideReason', v_override_reason,
      'dutyOverrideApprovedBy', case when v_override_reason is not null then v_actor_id end,
      'dutyAssessment', v_assessment->'dutyAssessment',
      'supervisorAcknowledgementRequired', true
    )
  );

  -- The established booking trigger calculates the assignment from the new
  -- exact-slot commitment, closes the old assignment and sends notifications.
  update public.bookings booking
  set updated_at = clock_timestamp()
  where booking.id = v_booking.id;

  select booking.*
  into v_booking
  from public.bookings booking
  where booking.id = p_booking_id;

  if v_booking.supervising_instructor_id is distinct from p_supervisor_id
    or v_booking.supervision_status <> 'assigned'
  then
    raise exception 'The supervisor allocation could not be applied safely';
  end if;

  update public.booking_supervision_assignments assignment
  set assignment_reason = case
    when v_previous_supervisor_id is null
      then case when v_roster_available then 'Allocated by a CFI / DCFI' else 'Allocated by a CFI / DCFI despite roster unavailability' end
    else 'Reassigned by a CFI / DCFI from the calendar'
  end
  where assignment.booking_id = v_booking.id
    and assignment.supervising_instructor_id = p_supervisor_id
    and assignment.status = 'assigned';

  insert into public.operations_audit_events (
    entity_type,
    entity_id,
    action,
    actor_id,
    before_data,
    after_data,
    metadata
  ) values (
    'booking',
    v_booking.id,
    case
      when v_previous_supervisor_id is null then 'cfi_supervisor_allocated'
      else 'cfi_supervisor_reassigned'
    end,
    v_actor_id,
    jsonb_build_object(
      'supervisionStatus', v_previous_supervision_status,
      'supervisingInstructorId', v_previous_supervisor_id
    ),
    jsonb_build_object(
      'supervisionStatus', 'assigned',
      'supervisingInstructorId', p_supervisor_id
    ),
    jsonb_build_object(
      'coveredStart', v_covered_start,
      'coveredEnd', v_covered_end,
      'assignedByCfi', v_actor_id,
      'rosterAvailabilityOverridden', not v_roster_available,
      'availabilityOverrideReason', v_availability_reason,
      'retrospectiveAllocation', v_booking.end_time <= now(),
      'dutyOverrideReason', v_override_reason,
      'dutyOverrideApprovedBy', case when v_override_reason is not null then v_actor_id end,
      'dutyAssessment', v_assessment->'dutyAssessment',
      'supervisorAcknowledgementRequired', true
    )
  );

  select portal_user.name
  into v_supervisor_name
  from public.users portal_user
  where portal_user.id = p_supervisor_id;

  return jsonb_build_object(
    'bookingId', v_booking.id,
    'supervisingInstructorId', p_supervisor_id,
    'supervisingInstructorName', coalesce(v_supervisor_name, 'Senior instructor'),
    'supervisionStatus', 'assigned',
    'bookingStatus', v_booking.status
  );
end;
$function$;
create or replace function private.enforce_booking_recurrence_limit() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare cap integer;
begin
 if new.recurrence_series_id is null then return new; end if;
 if tg_op='UPDATE' and new.recurrence_series_id is not distinct from old.recurrence_series_id then return new; end if;
 perform pg_advisory_xact_lock(hashtextextended('recurrence:'||new.recurrence_series_id::text,0));
 select max_recurrence_occurrences into cap from booking_rules_settings order by updated_at desc nulls last,id desc limit 1;
 cap:=coalesce(cap,12);
 if (select count(*) from bookings where recurrence_series_id=new.recurrence_series_id and id<>new.id)>=cap then
 raise exception 'Recurring bookings are limited to % total occurrences. Change the limit in Settings > Booking Rules.',cap;
 end if;
 return new;
end $$;
revoke all on function private.enforce_booking_recurrence_limit() from public;
create trigger enforce_booking_recurrence_limit before insert or update of recurrence_series_id on public.bookings for each row execute function private.enforce_booking_recurrence_limit();

