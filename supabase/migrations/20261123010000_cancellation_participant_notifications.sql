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
     or old.status is distinct from new.status then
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
      union select new.supervising_instructor_id where event_kind = 'booking_cancellation'
      union select old.supervising_instructor_id where event_kind = 'booking_cancellation'
    ) recipients
    where recipient_id is not null
      and (event_kind <> 'booking_cancellation' or recipient_id is distinct from coalesce(auth.uid(), new.cancelled_by));
  end if;

  return new;
end;
$function$

;
CREATE OR REPLACE FUNCTION private.notify_supervisor_booking_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare changes text[]:='{}'; instructor_name text; actor_name text; old_aircraft text; new_aircraft text; zone text:='Australia/Sydney';
begin
 -- Cancellation notifications are sent once by notify_booking_participants.
 if (old.deleted_at is null and new.deleted_at is not null)
   or (old.status is distinct from new.status and new.status in ('cancelled','no-show')) then return new; end if;
 if old.supervising_instructor_id is null
   or old.supervising_instructor_id is distinct from new.supervising_instructor_id
   or old.supervising_instructor_id=auth.uid() then return new; end if;
 select coalesce(nullif(timezone,''),'Australia/Sydney') into zone from public.organisation_settings order by updated_at desc nulls last limit 1;
 zone:=coalesce(zone,'Australia/Sydney');
 if old.start_time is distinct from new.start_time or old.end_time is distinct from new.end_time then
  changes:=array_append(changes,format('Time: %s–%s → %s–%s (%s)',to_char(old.start_time at time zone zone,'Dy DD Mon YYYY HH24:MI'),to_char(old.end_time at time zone zone,'DD Mon HH24:MI'),to_char(new.start_time at time zone zone,'Dy DD Mon YYYY HH24:MI'),to_char(new.end_time at time zone zone,'DD Mon HH24:MI'),zone));
 end if;
 if old.aircraft_id is distinct from new.aircraft_id or old.private_aircraft_registration is distinct from new.private_aircraft_registration or old.private_aircraft_type is distinct from new.private_aircraft_type then
  select registration into old_aircraft from public.aircraft where id=old.aircraft_id;
  select registration into new_aircraft from public.aircraft where id=new.aircraft_id;
  changes:=array_append(changes,format('Aircraft: %s → %s',coalesce(old_aircraft,nullif(old.private_aircraft_registration,''),'No aircraft'),coalesce(new_aircraft,nullif(new.private_aircraft_registration,''),'No aircraft')));
 end if;
 if old.instructor_id is distinct from new.instructor_id then
  changes:=array_append(changes,format('Instructor: %s → %s',coalesce((select name from users where id=old.instructor_id),'None'),coalesce((select name from users where id=new.instructor_id),'None')));
 end if;
 if old.student_id is distinct from new.student_id or old.guest_name is distinct from new.guest_name then changes:=array_append(changes,'Pilot / student changed.'); end if;
 if old.location_id is distinct from new.location_id or old.location is distinct from new.location then changes:=array_append(changes,format('Location: %s → %s',coalesce(old.location,'Not specified'),coalesce(new.location,'Not specified'))); end if;
 if old.booking_kind is distinct from new.booking_kind then changes:=array_append(changes,format('Session: %s → %s',coalesce(old.booking_kind,'flight'),coalesce(new.booking_kind,'flight'))); end if;
 if old.has_conflict is distinct from new.has_conflict then changes:=array_append(changes,case when new.has_conflict then 'Booking now has a resource conflict.' else 'Resource conflict cleared.' end); end if;
 if (old.deleted_at is null and new.deleted_at is not null) or (old.status is distinct from new.status and new.status in ('cancelled','no-show')) then
  changes:=array_append(changes,'Booking cancelled or marked as a no-show; supervision is no longer needed.');
 elsif (old.deleted_at is not null and new.deleted_at is null) or (old.status in ('cancelled','no-show') and new.status not in ('cancelled','no-show')) then
  changes:=array_append(changes,'Booking reinstated; check the supervision arrangement.');
 end if;
 if cardinality(changes)=0 then return new; end if;
 select name into instructor_name from public.users where id=new.instructor_id;
 select name into actor_name from public.users where id=auth.uid();
 insert into public.notifications(user_id,type,title,message,booking_id,metadata,is_read)
 values(new.supervising_instructor_id,'supervision_changed','Supervised booking changed',
 format('%s changed the booking you supervise for %s on %s. %s',coalesce(actor_name,'The system'),coalesce(instructor_name,'the instructor'),to_char(new.start_time at time zone zone,'Dy DD Mon YYYY'),array_to_string(changes,' ')),new.id,
 jsonb_build_object('notification_kind','supervised_booking_change','route','/calendar','booking_id',new.id,'actor_id',auth.uid(),'changes',to_jsonb(changes),'old_start',old.start_time,'old_end',old.end_time,'new_start',new.start_time,'new_end',new.end_time),false);
 return new;
end $function$

;
CREATE OR REPLACE FUNCTION public.cancel_recurring_booking_series_from_occurrence(p_booking_id uuid, p_cancellation_reason_id uuid DEFAULT NULL::uuid, p_cancellation_notes text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor_id uuid := auth.uid();
  v_source public.bookings%rowtype;
  v_reason public.booking_cancellation_reasons%rowtype;
  v_is_staff boolean := false;
  v_member_cancellation_enabled boolean := true;
  v_enforce_notice boolean := false;
  v_notice_hours integer := 0;
  v_notice_cutoff timestamptz;
  v_cancelled_at timestamptz := clock_timestamp();
  v_cancelled_count integer := 0;
  v_batch_id uuid := gen_random_uuid();
  v_recipients uuid[] := array[]::uuid[];
  v_first_start timestamptz;
  v_last_start timestamptz;
  v_local_timezone text := 'Australia/Sydney';
  v_summary_message text;
begin
  if p_booking_id is null then
    raise exception 'A booking is required' using errcode = '22023';
  end if;

  select * into v_source
  from public.bookings booking
  where booking.id = p_booking_id
  for update;

  if not found then
    raise exception 'Booking not found' using errcode = 'P0002';
  end if;
  if v_source.recurrence_series_id is null or v_source.recurrence_occurrence_index is null then
    raise exception 'This booking is not linked to a recurring series' using errcode = '22023';
  end if;
  if v_source.deleted_at is not null or v_source.status in ('cancelled', 'no-show', 'completed') then
    raise exception 'Only an active recurring booking can be cancelled' using errcode = '22023';
  end if;

  v_is_staff := public.current_user_has_staff_role();
  select coalesce(setting.allow_booking_cancellation, true)
    into v_member_cancellation_enabled
  from public.portal_ux_settings setting
  order by setting.updated_at desc nulls last
  limit 1;
  v_member_cancellation_enabled := coalesce(v_member_cancellation_enabled, true);

  if auth.role() <> 'service_role' and (
    v_actor_id is null
    or not (
      v_is_staff
      or (
        public.current_user_has_full_portal_access()
        and v_source.student_id = v_actor_id
        and not coalesce(v_source.is_guest_booking, false)
        and v_member_cancellation_enabled
      )
    )
  ) then
    raise exception 'You cannot cancel this recurring booking series' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_source.recurrence_series_id::text, 0));

  if auth.role() <> 'service_role' and not v_is_staff and exists (
    select 1
    from public.bookings booking
    where booking.recurrence_series_id = v_source.recurrence_series_id
      and booking.recurrence_occurrence_index >= v_source.recurrence_occurrence_index
      and booking.deleted_at is null
      and booking.status not in ('cancelled', 'no-show', 'completed')
      and booking.student_id is distinct from v_actor_id
  ) then
    raise exception 'You cannot cancel a series containing another member''s booking' using errcode = '42501';
  end if;

  if exists (
    select 1
    from public.bookings booking
    where booking.recurrence_series_id = v_source.recurrence_series_id
      and booking.recurrence_occurrence_index >= v_source.recurrence_occurrence_index
      and booking.deleted_at is null
      and booking.status not in ('cancelled', 'no-show', 'completed')
      and (
        coalesce(booking.flight_logged, false)
        or coalesce(booking.ground_session_logged, false)
        or exists (select 1 from public.flight_logs flight where flight.booking_id = booking.id)
        or exists (select 1 from public.ground_session_logs session where session.booking_id = booking.id)
      )
  ) then
    raise exception 'A selected occurrence already has a flight or ground-session log. Cancel unlogged bookings individually.'
      using errcode = 'P0001';
  end if;

  select coalesce(rules.enforce_cancellation_notice, false),
         greatest(coalesce(rules.cancellation_notice_hours, 0), 0)
    into v_enforce_notice, v_notice_hours
  from public.booking_rules_settings rules
  order by rules.updated_at desc nulls last
  limit 1;
  v_enforce_notice := coalesce(v_enforce_notice, false);
  v_notice_hours := coalesce(v_notice_hours, 0);
  v_notice_cutoff := v_cancelled_at + make_interval(hours => v_notice_hours);

  if v_enforce_notice and p_cancellation_reason_id is null and exists (
    select 1
    from public.bookings booking
    where booking.recurrence_series_id = v_source.recurrence_series_id
      and booking.recurrence_occurrence_index >= v_source.recurrence_occurrence_index
      and booking.deleted_at is null
      and booking.status not in ('cancelled', 'no-show', 'completed')
      and booking.start_time < v_cancelled_at + make_interval(hours => private.booking_cancellation_notice_hours(booking.instructor_id))
  ) then
    raise exception 'Select a cancellation reason because at least one booking is inside its cancellation notice period'
      using errcode = '22023';
  end if;

  if p_cancellation_reason_id is not null then
    select * into v_reason
    from public.booking_cancellation_reasons reason
    where reason.id = p_cancellation_reason_id;
    if not found then
      raise exception 'The selected cancellation reason is no longer available' using errcode = 'P0002';
    end if;
    if not coalesce(v_reason.is_active, false) then
      raise exception 'The selected cancellation reason is no longer active' using errcode = '22023';
    end if;
    if lower(v_reason.name) = 'other' and nullif(btrim(coalesce(p_cancellation_notes, '')), '') is null then
      raise exception 'Add cancellation notes when the reason is Other' using errcode = '22023';
    end if;
  end if;

  select min(booking.start_time), max(booking.start_time),
         coalesce(array_agg(distinct recipient.user_id) filter (where recipient.user_id is not null), array[]::uuid[])
    into v_first_start, v_last_start, v_recipients
  from public.bookings booking
  cross join lateral (
    values (booking.student_id), (booking.instructor_id), (booking.supervising_instructor_id)
  ) recipient(user_id)
  where booking.recurrence_series_id = v_source.recurrence_series_id
    and booking.recurrence_occurrence_index >= v_source.recurrence_occurrence_index
    and booking.deleted_at is null
    and booking.status not in ('cancelled', 'no-show', 'completed');

  perform set_config('bfc.recurring_edit_series_id', v_source.recurrence_series_id::text, true);

  update public.bookings booking
     set deleted_at = v_cancelled_at,
         status = case
           when v_enforce_notice
             and booking.start_time < v_cancelled_at + make_interval(hours => private.booking_cancellation_notice_hours(booking.instructor_id))
             and v_reason.fee_type = 'no_show'
           then 'no-show'
           else 'cancelled'
         end,
         cancellation_reason_id = v_reason.id,
         cancellation_reason_name = v_reason.name,
         cancellation_notes = nullif(btrim(coalesce(p_cancellation_notes, '')), ''),
         cancellation_fee_type = case
           when v_enforce_notice and booking.start_time < v_cancelled_at + make_interval(hours => private.booking_cancellation_notice_hours(booking.instructor_id))
           then coalesce(v_reason.fee_type, 'none')
           else 'none'
         end,
         cancellation_fee_amount = case
           when v_enforce_notice and booking.start_time < v_cancelled_at + make_interval(hours => private.booking_cancellation_notice_hours(booking.instructor_id))
           then coalesce(v_reason.fee_amount, 0)
           else 0
         end,
         cancelled_at = v_cancelled_at,
         cancelled_by = v_actor_id,
         has_conflict = false,
         waitlist_reason = null,
         waitlisted_by_defect_id = null,
         updated_at = v_cancelled_at
   where booking.recurrence_series_id = v_source.recurrence_series_id
     and booking.recurrence_occurrence_index >= v_source.recurrence_occurrence_index
     and booking.deleted_at is null
     and booking.status not in ('cancelled', 'no-show', 'completed');

  get diagnostics v_cancelled_count = row_count;
  if v_cancelled_count = 0 then
    raise exception 'No active future occurrences were found' using errcode = 'P0002';
  end if;

  perform public.promote_available_resource_waitlist();
  perform set_config('bfc.recurring_edit_series_id', '', true);

  select coalesce(nullif(setting.timezone, ''), v_local_timezone)
    into v_local_timezone
  from public.organisation_settings setting
  order by setting.updated_at desc nulls last
  limit 1;
  v_local_timezone := coalesce(v_local_timezone, 'Australia/Sydney');

  v_summary_message := format(
    '%s recurring %s from %s to %s cancelled.',
    v_cancelled_count,
    case when v_cancelled_count = 1 then 'booking' else 'bookings' end,
    to_char(v_first_start at time zone v_local_timezone, 'DD Mon YYYY HH24:MI'),
    to_char(v_last_start at time zone v_local_timezone, 'DD Mon YYYY HH24:MI')
  );

  insert into public.notifications(user_id, type, title, message, booking_id, metadata, is_read)
  select recipient_id,
         'booking',
         'Recurring booking series cancelled',
         v_summary_message,
         p_booking_id,
         jsonb_build_object(
           'notification_kind', 'booking_cancellation',
           'recurring_series_update', true,
           'recurring_edit_batch_id', v_batch_id::text,
           'recurrence_series_id', v_source.recurrence_series_id::text,
           'occurrence_count', v_cancelled_count,
           'booking_id', p_booking_id::text,
           'route', '/calendar'
         ),
         false
  from unnest(v_recipients) recipient_id
  where recipient_id is not null and recipient_id is distinct from v_actor_id
  on conflict do nothing;

  return jsonb_build_object(
    'seriesId', v_source.recurrence_series_id,
    'cancelledCount', v_cancelled_count,
    'firstStart', v_first_start,
    'lastStart', v_last_start,
    'batchId', v_batch_id
  );
end;
$function$

;
-- A cancellation must not be hidden by the first-hour recurring creation hold.
do $migration$
declare definition text;
begin
 select pg_get_functiondef('public.apply_notification_delivery_policy()'::regprocedure) into definition;
 if position('if booking_series_id is not null' in definition)=0 then
   raise exception 'Notification policy has changed; review cancellation patch';
 end if;
 definition:=replace(definition,'if booking_series_id is not null',
   'if notification_kind <> ''booking_cancellation'' and booking_series_id is not null');
 execute definition;
end
$migration$;
