CREATE OR REPLACE FUNCTION public.notify_booking_participants()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  event_kind text;
  event_title text;
  event_message text;
  local_timezone text := 'Australia/Sydney';
  aircraft_registration text;
  changes text[] := '{}';
begin
  if tg_op = 'INSERT' then
    if new.deleted_at is not null or new.status = 'cancelled' then return new; end if;
    event_kind := 'booking_confirmation';
    event_title := case when new.status = 'pending_approval' then 'Booking request received' else 'Booking confirmed' end;
  elsif (old.deleted_at is null and new.deleted_at is not null)
     or (old.status is distinct from new.status and new.status in ('cancelled', 'no-show')) then
    event_kind := 'booking_cancellation';
    event_title := 'Booking cancelled';
  elsif coalesce(old.has_conflict, false) is distinct from coalesce(new.has_conflict, false) then
    event_kind := 'booking_waitlist';
    event_title := case when coalesce(new.has_conflict, false) then 'Booking needs attention' else 'Booking conflict cleared' end;
  elsif old.start_time is distinct from new.start_time
     or old.end_time is distinct from new.end_time
     or old.aircraft_id is distinct from new.aircraft_id
     or old.instructor_id is distinct from new.instructor_id
     or old.status is distinct from new.status
     or old.student_id is distinct from new.student_id
     or old.supervising_instructor_id is distinct from new.supervising_instructor_id
     or old.supervision_required is distinct from new.supervision_required
     or old.location_id is distinct from new.location_id
     or old.location is distinct from new.location
     or old.private_aircraft_registration is distinct from new.private_aircraft_registration
     or old.private_aircraft_type is distinct from new.private_aircraft_type
     or old.booking_kind is distinct from new.booking_kind
     or old.guest_name is distinct from new.guest_name then
    event_kind := 'booking_change';
    event_title := 'Booking updated';
  else
    return new;
  end if;

  select coalesce(nullif(timezone, ''), local_timezone)
  into local_timezone
  from public.organisation_settings
  order by updated_at desc nulls last
  limit 1;

  local_timezone := coalesce(local_timezone, 'Australia/Sydney');

  select registration into aircraft_registration
  from public.aircraft
  where id = new.aircraft_id;

  event_message := case event_kind
    when 'booking_cancellation' then
      format('The booking for %s on %s has been cancelled.',
        coalesce(aircraft_registration, 'your session'),
        to_char(new.start_time at time zone local_timezone, 'DD Mon YYYY HH24:MI'))
    when 'booking_waitlist' then
      case when coalesce(new.has_conflict, false) then
        format('The booking for %s on %s has a resource conflict and needs review.',
          coalesce(aircraft_registration, 'your session'),
          to_char(new.start_time at time zone local_timezone, 'DD Mon YYYY HH24:MI'))
      else
        format('The resource conflict for %s on %s has been cleared.',
          coalesce(aircraft_registration, 'your session'),
          to_char(new.start_time at time zone local_timezone, 'DD Mon YYYY HH24:MI'))
      end
    else
      format('%s is scheduled for %s to %s.',
        coalesce(aircraft_registration, case when new.booking_kind = 'ground' then 'Your ground session' else 'Your booking' end),
        to_char(new.start_time at time zone local_timezone, 'DD Mon YYYY HH24:MI'),
        to_char(new.end_time at time zone local_timezone, 'HH24:MI'))
  end;


  if tg_op = 'UPDATE' and event_kind in ('booking_change','booking_waitlist') then
    if old.start_time is distinct from new.start_time or old.end_time is distinct from new.end_time then
      changes := array_append(changes, format('Time: %s–%s → %s–%s.',
        to_char(old.start_time at time zone local_timezone,'DD Mon YYYY HH24:MI'),to_char(old.end_time at time zone local_timezone,'HH24:MI'),
        to_char(new.start_time at time zone local_timezone,'DD Mon YYYY HH24:MI'),to_char(new.end_time at time zone local_timezone,'HH24:MI')));
    end if;
    if old.aircraft_id is distinct from new.aircraft_id or old.private_aircraft_registration is distinct from new.private_aircraft_registration or old.private_aircraft_type is distinct from new.private_aircraft_type then
      changes := array_append(changes,format('Aircraft: %s.',coalesce(aircraft_registration,nullif(new.private_aircraft_registration,''),'No aircraft')));
    end if;
    if old.instructor_id is distinct from new.instructor_id then
      changes := array_append(changes,format('Instructor: %s → %s.',coalesce((select name from public.users where id=old.instructor_id),'None'),coalesce((select name from public.users where id=new.instructor_id),'None')));
    end if;
    if old.supervising_instructor_id is distinct from new.supervising_instructor_id or old.supervision_required is distinct from new.supervision_required then
      changes := array_append(changes,format('Supervisor: %s → %s.',coalesce((select name from public.users where id=old.supervising_instructor_id),'None'),coalesce((select name from public.users where id=new.supervising_instructor_id),'None')));
    end if;
    if old.student_id is distinct from new.student_id or old.guest_name is distinct from new.guest_name then changes := array_append(changes,'Pilot / student changed.'); end if;
    if old.location_id is distinct from new.location_id or old.location is distinct from new.location then changes := array_append(changes,format('Location: %s.',coalesce(new.location,'Not specified'))); end if;
    if old.booking_kind is distinct from new.booking_kind then changes := array_append(changes,format('Session: %s.',new.booking_kind)); end if;
    if old.status is distinct from new.status then changes := array_append(changes,format('Status: %s.',replace(new.status,'_',' '))); end if;
    event_message := event_message || ' ' || array_to_string(changes,' ');
  end if;

  if tg_op = 'INSERT' then
    insert into public.notifications(user_id, type, title, message, booking_id, metadata, is_read)
    select distinct recipient_id,
      'booking',
      event_title,
      event_message,
      new.id,
      jsonb_build_object(
        'notification_kind', event_kind,
        'booking_id', new.id,
        'route', '/calendar'
      ),
      false
    from (
      values (new.student_id), (new.instructor_id)
    ) recipients(recipient_id)
    where recipient_id is not null;
  else
    insert into public.notifications(user_id, type, title, message, booking_id, metadata, is_read)
    select recipient_id,
      'booking',
      event_title,
      event_message,
      new.id,
      jsonb_build_object(
        'notification_kind', event_kind,
        'booking_id', new.id,
        'route', '/calendar'
      ),
      false
    from (
      select new.student_id as recipient_id
      union select new.instructor_id
      union select old.student_id
      union select old.instructor_id
      union select new.supervising_instructor_id where event_kind in ('booking_cancellation', 'booking_change', 'booking_waitlist')
      union select old.supervising_instructor_id where event_kind in ('booking_cancellation', 'booking_change', 'booking_waitlist')
    ) recipients
    where recipient_id is not null
      and recipient_id is distinct from auth.uid()
      and (event_kind <> 'booking_cancellation' or recipient_id is distinct from coalesce(auth.uid(), new.cancelled_by));
  end if;

  return new;
end;
$function$

;
CREATE OR REPLACE FUNCTION public.record_booking_duty_and_supervision()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_assessment_id uuid;
  v_old_supervisor uuid;
  v_instructor_name text;
  v_supervisor_name text;
  v_supervision_changed boolean;
  v_assessment_changed boolean;
  v_period record;
begin
  if tg_op = 'INSERT' then
    v_old_supervisor := null;
    v_supervision_changed := true;
    v_assessment_changed := true;
  else
    v_old_supervisor := old.supervising_instructor_id;
    v_supervision_changed := old.supervision_required is distinct from new.supervision_required
      or v_old_supervisor is distinct from new.supervising_instructor_id;
    v_assessment_changed := old.duty_assessment is distinct from new.duty_assessment;
  end if;
  if new.duty_assessment is not null and v_assessment_changed then
    insert into public.fatigue_assessments(instructor_id, booking_id, assessed_start, assessed_end, result, assessment, created_by)
    values (new.instructor_id, new.id, new.start_time, new.end_time, coalesce(new.duty_assessment->>'result', 'clear'), new.duty_assessment, auth.uid())
    returning id into v_assessment_id;
    if new.duty_assessment->>'result' = 'warning' and length(btrim(coalesce(new.duty_override_reason, ''))) >= 10 then
      insert into public.duty_rule_overrides(booking_id, instructor_id, assessment_id, reason, rule_codes, overridden_by)
      values (new.id, new.instructor_id, v_assessment_id, new.duty_override_reason,
        array(select jsonb_array_elements_text(coalesce(new.duty_assessment->'ruleCodes', '[]'::jsonb))), auth.uid());
    end if;
  end if;

  if new.supervision_required and v_supervision_changed then
    update public.booking_supervision_assignments set status = 'reassigned', replaced_at = now()
     where booking_id = new.id and status in ('assigned', 'acknowledged');
    if new.supervising_instructor_id is not null then
      insert into public.booking_supervision_assignments(booking_id, supervising_instructor_id, status, assignment_reason, created_by)
      values (new.id, new.supervising_instructor_id, 'assigned', case when v_old_supervisor is null then 'Highest-priority eligible available supervisor' else 'Automatically reassigned after availability changed' end, auth.uid());
    else
      insert into public.booking_supervision_assignments(booking_id, status, assignment_reason, created_by)
      values (new.id, 'unassigned', 'No eligible authorised senior instructor is available', auth.uid());
    end if;

    select name into v_instructor_name from public.users where id = new.instructor_id;
    select name into v_supervisor_name from public.users where id = new.supervising_instructor_id;

    if v_old_supervisor is not null and tg_op = 'INSERT' then
      insert into public.notifications(user_id, type, title, message, booking_id, metadata)
      values (v_old_supervisor, 'supervision_changed', 'Supervision assignment changed', format('You are no longer assigned to supervise %s''s booking.', coalesce(v_instructor_name, 'the instructor')), new.id, jsonb_build_object('supervisionStatus', new.supervision_status));
    end if;
    if new.supervising_instructor_id is not null then
      if tg_op = 'INSERT' then
      insert into public.notifications(user_id, type, title, message, booking_id, metadata)
      values (new.supervising_instructor_id, 'supervision_assigned', 'Supervision assignment', format('You are assigned to supervise %s from %s to %s.', coalesce(v_instructor_name, 'an instructor'), to_char(new.start_time at time zone 'Australia/Sydney', 'DD Mon HH24:MI'), to_char(new.end_time at time zone 'Australia/Sydney', 'HH24:MI')), new.id, jsonb_build_object('instructorId', new.instructor_id));
      insert into public.notifications(user_id, type, title, message, booking_id, metadata)
      values (new.instructor_id, 'supervision_assigned', 'Supervisor assigned', format('%s is assigned as supervising senior instructor.', coalesce(v_supervisor_name, 'A senior instructor')), new.id, jsonb_build_object('supervisorId', new.supervising_instructor_id));
      end if;
    else
      insert into public.notifications(user_id, type, title, message, booking_id, metadata)
      select u.id, 'supervision_required', 'Unsupervised booking needs attention', format('%s''s booking at %s has returned to pending because no authorised supervisor is available.', coalesce(v_instructor_name, 'An instructor'), to_char(new.start_time at time zone 'Australia/Sydney', 'DD Mon HH24:MI')), new.id, jsonb_build_object('instructorId', new.instructor_id)
        from public.users u
       where u.id is distinct from auth.uid()
         and (u.id = new.instructor_id
          or exists (select 1 from public.user_roles ur where ur.user_id = u.id and ur.role = 'admin')
          or exists (select 1 from public.senior_instructor_authorisations a where a.instructor_id = u.id and a.is_active));
    end if;
  elsif tg_op = 'UPDATE' then
    if old.supervision_required and not new.supervision_required then
      update public.booking_supervision_assignments
         set status = 'cancelled', replaced_at = now()
       where booking_id = new.id and status in ('assigned', 'acknowledged');
    end if;
  end if;

  insert into public.operations_audit_events(entity_type, entity_id, action, actor_id, before_data, after_data)
  values ('booking', new.id, lower(tg_op), auth.uid(), case when tg_op = 'UPDATE' then to_jsonb(old) else null end, to_jsonb(new));
  for v_period in select id from public.duty_periods d where d.instructor_id = new.instructor_id and coalesce(d.actual_start, d.planned_start) < new.end_time and coalesce(d.actual_end, d.planned_end, now()) > new.start_time loop
    perform public.sync_duty_segments(v_period.id);
  end loop;
  if tg_op = 'UPDATE' then
    if old.instructor_id is distinct from new.instructor_id or old.start_time is distinct from new.start_time or old.end_time is distinct from new.end_time then
      for v_period in select id from public.duty_periods d where d.instructor_id = old.instructor_id and coalesce(d.actual_start, d.planned_start) < old.end_time and coalesce(d.actual_end, d.planned_end, now()) > old.start_time loop
        perform public.sync_duty_segments(v_period.id);
      end loop;
    end if;
  end if;
  return new;
end;
$function$

;
CREATE OR REPLACE FUNCTION public.apply_notification_delivery_policy()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  config public.notification_settings%rowtype;
  preference public.user_preferences%rowtype;
  notification_kind text := coalesce(new.metadata ->> 'notification_kind', '');
  is_maintenance boolean := (
    new.type in ('reminder', 'conflict', 'system')
    and (
      new.metadata ? 'aircraft_id'
      or new.metadata ? 'milestone_id'
      or new.metadata ? 'defect_id'
    )
  );
  booking_series_id uuid;
  booking_series_finalised_at timestamptz;
  booking_created_at timestamptz;
begin
  -- Every notification-producing booking trigger runs while each occurrence
  -- is inserted. Hold those messages until the client finalises the series and
  -- emits one summary. The age guard prevents a partially-created series from
  -- suppressing a genuine edit forever if the browser disappears mid-save.
  if new.booking_id is not null
     and notification_kind <> 'recurring_booking_confirmation' then
    select b.recurrence_series_id,
           b.recurrence_notifications_finalised_at,
           b.created_at
      into booking_series_id, booking_series_finalised_at, booking_created_at
      from public.bookings b
     where b.id = new.booking_id;

    if notification_kind not in ('booking_cancellation','booking_change') and booking_series_id is not null
       and booking_series_finalised_at is null
       and booking_created_at >= now() - interval '1 hour' then
      return null;
    end if;
  end if;

  -- Protect every notification source from accidental rapid re-insertion.
  -- This also prevents one person who occupies two booking roles from
  -- receiving the same alert twice.
  if exists (
    select 1
      from public.notifications existing
     where existing.user_id = new.user_id
       and existing.type = new.type
       and existing.title = new.title
       and existing.message = new.message
       and existing.booking_id is not distinct from new.booking_id
       and existing.created_at >= now() - interval '5 minutes'
  ) then
    return null;
  end if;

  select * into config
  from public.notification_settings
  order by updated_at desc nulls last
  limit 1;

  if config.id is null then
    return new;
  end if;

  if not config.in_app_notifications_enabled then
    return null;
  end if;

  if notification_kind in ('booking_confirmation', 'recurring_booking_confirmation')
     and not config.booking_confirmation_enabled then return null; end if;
  if notification_kind = 'booking_change' and not config.booking_change_notification_enabled then return null; end if;
  if notification_kind = 'booking_cancellation' and not config.cancellation_notification_enabled then return null; end if;
  if notification_kind = 'booking_waitlist' and not config.waitlist_notification_enabled then return null; end if;

  if new.type in ('booking_approval', 'licence_verification', 'supervision_required')
     and not config.approval_request_notification_enabled then
    return null;
  end if;

  if new.type in ('supervision_assigned', 'supervision_changed')
     and not config.booking_change_notification_enabled then
    return null;
  end if;

  if is_maintenance and not config.maintenance_alert_enabled then
    return null;
  end if;

  if is_maintenance and new.metadata ? 'defect_id' and not config.defect_report_notification_enabled then
    return null;
  end if;

  select * into preference
  from public.user_preferences
  where user_id = new.user_id
  limit 1;

  if is_maintenance and preference.id is not null and not preference.maintenance_alerts then
    return null;
  end if;

  return new;
end;
$function$

;
drop trigger if exists notify_unchanged_supervisor_after_booking_change on public.bookings;
;
