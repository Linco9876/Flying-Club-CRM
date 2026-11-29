-- Specific supervision block reasons and audited CFI duty overrides.
create or replace function private.supervision_slot_assessment(
 p_supervisor_id uuid, p_trainee_instructor_id uuid, p_start timestamptz,
 p_end timestamptz, p_location text, p_activity_type text, p_exclude_booking_id uuid
) returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare a public.senior_instructor_authorisations%rowtype; reasons text[]:=array[]::text[]; duty jsonb;
begin
 if p_supervisor_id is null or p_supervisor_id=p_trainee_instructor_id then
  reasons:=array_append(reasons,'The booking instructor cannot supervise themselves.');
 end if;
 if p_start is null or p_end is null or p_end<=p_start then
  reasons:=array_append(reasons,'The supervision times are invalid.');
 end if;
 if not exists(select 1 from public.users where id=p_supervisor_id and coalesce(is_active,true)) then
  reasons:=array_append(reasons,'The selected supervisor is not an active portal user.');
 end if;
 select * into a from public.senior_instructor_authorisations where instructor_id=p_supervisor_id and is_active;
 if not found then
  reasons:=array_append(reasons,'No active senior-instructor supervision authorisation is recorded.');
 else
  if p_end>=now() and a.effective_from>(p_start at time zone 'Australia/Sydney')::date then
   reasons:=array_append(reasons,'The supervision authorisation has not started for these dates.');
  end if;
  if a.effective_to<(p_end at time zone 'Australia/Sydney')::date then
   reasons:=array_append(reasons,'The supervision authorisation expires before this booking.');
  end if;
  if a.qualification_expires_on<(p_end at time zone 'Australia/Sydney')::date then
   reasons:=array_append(reasons,'The supervisor qualification expires before this booking.');
  end if;
  if not a.remote_supervision_allowed and cardinality(a.locations)>0 and not exists(
    select 1 from unnest(a.locations) l where lower(l)=lower(coalesce(p_location,'Bendigo'))) then
   reasons:=array_append(reasons,'The supervision authorisation does not cover this location.');
  end if;
  if cardinality(a.activity_types)>0 and not exists(
    select 1 from unnest(a.activity_types) t where lower(t)=lower(coalesce(p_activity_type,'flight'))) then
   reasons:=array_append(reasons,'The supervision authorisation does not cover this activity.');
  end if;
  if cardinality(reasons)=0 and not private.supervision_capacity_available_for_slot(
    p_supervisor_id,p_trainee_instructor_id,p_start,p_end,p_exclude_booking_id,a.maximum_concurrent) then
   reasons:=array_append(reasons,format('Concurrent-supervision capacity is exceeded (maximum %s instructors).',a.maximum_concurrent));
  end if;
 end if;
 if cardinality(reasons)>0 then
  return jsonb_build_object('allowed',false,'canOverrideDuty',false,'reasons',to_jsonb(reasons));
 end if;
 duty:=private.assess_instructor_duty_booking_span_base(p_supervisor_id,p_start,p_end,p_exclude_booking_id,true);
 if private.supervisor_duty_available_for_slot(p_supervisor_id,p_start,p_end,p_exclude_booking_id) then
  return jsonb_build_object('allowed',true,'canOverrideDuty',false,'reasons','[]'::jsonb,'dutyAssessment',duty);
 end if;
 select array_agg(w->>'message') into reasons from jsonb_array_elements(coalesce(duty->'warnings','[]'::jsonb)) w
 where w->>'code' is distinct from 'MAX_DAILY_BOOKED_FLIGHT';
 return jsonb_build_object('allowed',false,
  'canOverrideDuty',duty->>'result'='warning' and coalesce(cardinality(reasons),0)>0,
  'reasons',to_jsonb(coalesce(reasons,array['Duty limits could not be assessed. Refresh and try again.'])),
  'dutyAssessment',duty);
end;
$$;
revoke all on function private.supervision_slot_assessment(uuid,uuid,timestamptz,timestamptz,text,text,uuid) from public,anon,authenticated;
create or replace function private.manual_supervisor_available_for_slot(
 p_supervisor_id uuid,p_trainee_instructor_id uuid,p_start timestamptz,p_end timestamptz,
 p_location text,p_activity_type text,p_exclude_booking_id uuid default null
) returns boolean language plpgsql stable security definer set search_path=public,pg_temp as $$
declare assessment jsonb;
begin
 assessment:=private.supervision_slot_assessment(p_supervisor_id,p_trainee_instructor_id,p_start,p_end,p_location,p_activity_type,p_exclude_booking_id);
 if assessment->>'allowed'='true' then return true; end if;
 if assessment->>'canOverrideDuty' is distinct from 'true' then return false; end if;
 -- Only CFI allocation can create this metadata. Clients have SELECT access only.
 -- A changed booking, supervisor, scope or coverage window cannot reuse approval.
 return exists(select 1 from public.booking_supervision_commitments c
  where c.booking_id=p_exclude_booking_id and c.status='accepted'
   and c.supervising_instructor_id=p_supervisor_id and c.booking_instructor_id=p_trainee_instructor_id
   and c.covered_start=p_start and c.covered_end=p_end
   and lower(c.booking_location)=lower(coalesce(p_location,'Bendigo'))
   and lower(c.activity_type)=lower(coalesce(p_activity_type,'flight'))
   and nullif(btrim(c.metadata->>'dutyOverrideReason'),'') is not null
   and c.metadata->>'dutyOverrideApprovedBy'=c.metadata->>'assignedByCfi');
end;
$$;
CREATE OR REPLACE FUNCTION public.assign_booking_supervisor(p_booking_id uuid, p_supervisor_id uuid, p_duty_override_reason text)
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
  if v_booking.end_time <= now() then
    raise exception 'Past bookings cannot receive a new supervisor allocation';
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
      'rosterAvailabilityOverridden', true,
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
      then 'Allocated by a CFI / DCFI despite roster unavailability'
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
      'rosterAvailabilityOverridden', true,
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

create or replace function public.assign_booking_supervisor(p_booking_id uuid,p_supervisor_id uuid)
returns jsonb language sql security definer set search_path=public,pg_temp as $$
 select public.assign_booking_supervisor(p_booking_id,p_supervisor_id,null::text);
$$;
revoke all on function public.assign_booking_supervisor(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.assign_booking_supervisor(uuid,uuid,text) to authenticated,service_role;
insert into private.function_permission_manifest(signature,function_name,classification,allowed_roles,security_definer,fixed_search_path,rationale,reviewed_at)
values('public.assign_booking_supervisor(p_booking_id uuid, p_supervisor_id uuid, p_duty_override_reason text)',
'assign_booking_supervisor','authenticated_self_service',array['authenticated','service_role'],true,true,
'CFI/DCFI-only allocation with explicit, audited duty override limited to the exact supervision commitment. Authorisation and concurrent capacity remain mandatory.',date '2026-09-25')
on conflict(signature) do update set rationale=excluded.rationale,reviewed_at=excluded.reviewed_at;
select private.assert_function_permission_manifest();
notify pgrst,'reload schema';

CREATE OR REPLACE FUNCTION public.accept_booking_supervision(p_booking_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_actor_id uuid := auth.uid();
  v_booking public.bookings%rowtype;
  v_requirement public.instructor_supervision_requirements%rowtype;
  v_preflight_minutes integer := 30;
  v_postflight_minutes integer := 30;
  v_activity_type text;
  v_covered_start timestamptz;
  v_covered_end timestamptz;
  v_supervisor_name text;
  v_assessment jsonb;
begin
  if v_actor_id is null then
    raise exception 'Sign in again before accepting supervision';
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
    raise exception 'Only an open booking can be accepted for supervision';
  end if;
  if v_booking.end_time <= now() then
    raise exception 'Past bookings cannot receive a new supervision commitment';
  end if;
  if v_booking.instructor_id is null then
    raise exception 'This booking does not have an instructor who requires supervision';
  end if;
  if not v_booking.supervision_required
    or v_booking.supervision_status <> 'pending'
  then
    raise exception 'This booking no longer needs a manual supervisor';
  end if;
  if exists (
    select 1 from public.flight_logs flight_log
    where flight_log.booking_id = v_booking.id
  ) or exists (
    select 1 from public.ground_session_logs ground_log
    where ground_log.booking_id = v_booking.id
  ) then
    raise exception 'A logged activity cannot receive a new supervision commitment';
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
    v_preflight_minutes := coalesce(v_requirement.preflight_minutes, 30);
    v_postflight_minutes := coalesce(v_requirement.postflight_minutes, 30);
  end if;

  v_covered_start := v_booking.start_time
    - make_interval(mins => v_preflight_minutes);
  v_covered_end := v_booking.end_time
    + make_interval(mins => v_postflight_minutes);

  v_assessment := private.supervision_slot_assessment(
    v_actor_id,v_booking.instructor_id,v_covered_start,v_covered_end,
    coalesce(v_booking.location,'Bendigo'),v_activity_type,v_booking.id);
  if v_assessment->>'allowed' is distinct from 'true' then
    raise exception using
      message = (select string_agg(reason, ' ') from jsonb_array_elements_text(v_assessment->'reasons') reason),
      detail = (v_assessment || jsonb_build_object('code','SUPERVISION_BLOCKED','canOverrideDuty',
        public.current_user_is_cfi() and v_assessment->>'canOverrideDuty'='true'))::text;
  end if;

  update public.booking_supervision_commitments commitment
  set status = 'invalidated',
      ended_at = clock_timestamp(),
      ended_by = v_actor_id,
      end_reason = 'Replaced by a new manual supervision commitment',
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
    v_actor_id,
    v_booking.instructor_id,
    v_covered_start,
    v_covered_end,
    coalesce(v_booking.location, 'Bendigo'),
    v_activity_type,
    jsonb_build_object(
      'bookingStart', v_booking.start_time,
      'bookingEnd', v_booking.end_time,
      'source', 'booking_action_menu',
      'rosterAvailabilityOverridden', true
    )
  );

  -- Touching the booking invokes the existing preparation and record triggers.
  -- find_available_supervisor now sees the locked, exact-slot commitment.
  update public.bookings booking
  set updated_at = clock_timestamp()
  where booking.id = v_booking.id;

  select booking.*
  into v_booking
  from public.bookings booking
  where booking.id = p_booking_id;

  if v_booking.supervising_instructor_id is distinct from v_actor_id
    or v_booking.supervision_status = 'pending'
  then
    raise exception 'The supervision commitment could not be applied safely';
  end if;

  update public.bookings booking
  set supervision_status = 'acknowledged',
      updated_at = clock_timestamp()
  where booking.id = v_booking.id;

  update public.booking_supervision_assignments assignment
  set status = 'acknowledged',
      assignment_reason = 'Authorised senior instructor explicitly committed despite roster unavailability',
      acknowledged_at = clock_timestamp()
  where assignment.booking_id = v_booking.id
    and assignment.supervising_instructor_id = v_actor_id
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
    'manual_supervision_accepted',
    v_actor_id,
    jsonb_build_object(
      'supervisionStatus', 'pending',
      'supervisingInstructorId', null
    ),
    jsonb_build_object(
      'supervisionStatus', 'acknowledged',
      'supervisingInstructorId', v_actor_id
    ),
    jsonb_build_object(
      'coveredStart', v_covered_start,
      'coveredEnd', v_covered_end,
      'rosterAvailabilityOverridden', true
    )
  );

  select portal_user.name
  into v_supervisor_name
  from public.users portal_user
  where portal_user.id = v_actor_id;

  return jsonb_build_object(
    'bookingId', v_booking.id,
    'supervisingInstructorId', v_actor_id,
    'supervisingInstructorName', coalesce(v_supervisor_name, 'Senior instructor'),
    'supervisionStatus', 'acknowledged',
    'bookingStatus', (
      select booking.status from public.bookings booking where booking.id = v_booking.id
    )
  );
end;
$function$;
