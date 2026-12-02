alter table public.calendar_settings
  add column aircraft_downtime_types text[] not null default array['Maintenance','Unavailable']::text[],
  add constraint calendar_aircraft_downtime_types_size
    check (cardinality(aircraft_downtime_types) between 1 and 20 and array_position(aircraft_downtime_types, null) is null);

create table public.aircraft_downtime (
  id uuid primary key default gen_random_uuid(),
  aircraft_id uuid not null references public.aircraft(id),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  label text not null check (label = btrim(label) and char_length(label) between 1 and 60),
  updated_at timestamptz not null default clock_timestamp(),
  cancelled_at timestamptz,
  check (isfinite(starts_at) and isfinite(ends_at) and starts_at < ends_at)
);
create index aircraft_downtime_active_slots
  on public.aircraft_downtime(aircraft_id, starts_at, ends_at) where cancelled_at is null;
create index aircraft_downtime_calendar_range
  on public.aircraft_downtime(starts_at, ends_at) where cancelled_at is null;

create table public.aircraft_downtime_history (
  id bigint generated always as identity primary key,
  downtime_id uuid not null references public.aircraft_downtime(id),
  actor_id uuid not null,
  action text not null check (action in ('created', 'updated', 'cancelled')),
  changed_at timestamptz not null default clock_timestamp(),
  previous jsonb,
  current jsonb not null
);
create index aircraft_downtime_history_period on public.aircraft_downtime_history(downtime_id, changed_at desc);

alter table public.aircraft_downtime enable row level security;
alter table public.aircraft_downtime_history enable row level security;
revoke all on public.aircraft_downtime, public.aircraft_downtime_history from public, anon, authenticated, service_role;
grant select on public.aircraft_downtime to authenticated, service_role;
grant select on public.aircraft_downtime_history to authenticated;
create policy "Portal users can see scheduled aircraft downtime"
on public.aircraft_downtime for select to authenticated
using ((select public.current_user_has_full_portal_access()));
alter publication supabase_realtime add table public.aircraft_downtime;
create policy "Staff can see aircraft downtime history"
on public.aircraft_downtime_history for select to authenticated
using ((select public.current_user_has_full_portal_access()) and (select public.current_user_has_staff_role()));

create function private.aircraft_downtime_label(p_aircraft_id uuid, p_start timestamptz, p_end timestamptz)
returns text language sql stable set search_path = public, pg_temp as $$
  select d.label
  from public.aircraft_downtime d
  where d.aircraft_id = p_aircraft_id and d.cancelled_at is null
    and d.starts_at < p_end and d.ends_at > p_start
  order by d.starts_at
  limit 1;
$$;
revoke all on function private.aircraft_downtime_label(uuid, timestamptz, timestamptz) from public, anon, authenticated, service_role;

create function private.prevent_booking_during_aircraft_downtime()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_label text;
begin
  if new.aircraft_id is null or new.aircraft_id = '00000000-0000-4000-8000-000000000001'::uuid
     or new.deleted_at is not null
     or new.status not in ('confirmed', 'pending_approval', 'pending_supervision')
     or new.end_time <= statement_timestamp() then
    return new;
  end if;
  if tg_op = 'UPDATE' and
      row(new.aircraft_id,new.start_time,new.end_time,new.deleted_at) is not distinct from
      row(old.aircraft_id,old.start_time,old.end_time,old.deleted_at)
      and old.status in ('confirmed', 'pending_approval', 'pending_supervision')
      and (new.status <> 'confirmed' or new.status = old.status)
      and not (coalesce(old.has_conflict,false) and not coalesce(new.has_conflict,false)) then
    return new;
  end if;
  -- The conflict trigger has already locked old and new resources in order.
  -- Keep this lock for updates that only change has_conflict.
  perform pg_advisory_xact_lock(hashtextextended('aircraft:' || new.aircraft_id::text, 0));
  v_label := private.aircraft_downtime_label(new.aircraft_id, new.start_time, new.end_time);
  if v_label is not null then
    raise exception using errcode = '23514',
      message = 'Aircraft unavailable during this time (' || v_label || '). Choose another aircraft or time.';
  end if;
  return new;
end;
$$;
revoke all on function private.prevent_booking_during_aircraft_downtime() from public, anon, authenticated, service_role;
-- PostgreSQL runs BEFORE triggers in name order. The conflict-policy trigger
-- must take all resource locks before this guard takes the aircraft lock.
create trigger apply_booking_downtime_guard
before insert or update of aircraft_id, start_time, end_time, status, deleted_at, has_conflict
on public.bookings for each row execute function private.prevent_booking_during_aircraft_downtime();

create function private.prevent_voucher_hold_during_aircraft_downtime()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $hold$
begin
  if new.checkout_intent = 'book_now' and new.payment_status = 'pending'
    and new.held_aircraft_id is not null and new.hold_expires_at > statement_timestamp() then
    perform pg_advisory_xact_lock(hashtextextended('aircraft:' || new.held_aircraft_id::text, 0));
    if private.aircraft_downtime_label(new.held_aircraft_id, new.held_start_time, new.held_end_time) is not null then
      raise exception 'The aircraft is unavailable during that time. Choose another slot.' using errcode = '23P01';
    end if;
  end if;
  return new;
end;
$hold$;
revoke all on function private.prevent_voucher_hold_during_aircraft_downtime() from public, anon, authenticated, service_role;
create trigger prevent_voucher_hold_during_aircraft_downtime
before insert or update of held_aircraft_id, held_start_time, held_end_time, hold_expires_at, payment_status, checkout_intent
on public.trial_flight_vouchers for each row execute function private.prevent_voucher_hold_during_aircraft_downtime();

create function public.save_aircraft_downtime(
  p_aircraft_id uuid, p_starts_at timestamptz, p_ends_at timestamptz, p_label text,
  p_id uuid default null, p_expected_updated_at timestamptz default null,
  p_acknowledged_booking_ids uuid[] default '{}'::uuid[]
)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := auth.uid();
  v_label text := btrim(p_label);
  v_previous public.aircraft_downtime%rowtype;
  v_saved public.aircraft_downtime%rowtype;
  v_conflicts jsonb;
begin
  if v_actor is null or not public.current_user_has_full_portal_access() or not public.current_user_has_staff_role() then
    raise exception 'Only staff can manage aircraft downtime.' using errcode = '42501';
  end if;
  if p_starts_at is null or p_ends_at is null or not isfinite(p_starts_at) or not isfinite(p_ends_at) or p_ends_at <= p_starts_at then
    raise exception 'Choose an end time after the start time.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.aircraft where id = p_aircraft_id and not is_archived)
     or p_aircraft_id = '00000000-0000-4000-8000-000000000001'::uuid then
    raise exception 'Choose an active club aircraft.' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('aircraft:' || p_aircraft_id::text, 0));
  if p_id is not null then
    select * into v_previous from public.aircraft_downtime where id=p_id and cancelled_at is null for update;
    if not found or v_previous.aircraft_id <> p_aircraft_id or v_previous.updated_at is distinct from p_expected_updated_at then
      raise exception 'This downtime has changed. Reopen it and try again.' using errcode = '40001';
    end if;
  end if;
  if v_label is null or char_length(v_label) not between 1 and 60
    or (v_label is distinct from v_previous.label and not v_label = any(
      coalesce((select aircraft_downtime_types from public.calendar_settings limit 1), array['Maintenance','Unavailable']::text[])
    )) then
    raise exception 'Choose a configured downtime type.' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.aircraft_downtime d
    where d.aircraft_id = p_aircraft_id and d.id is distinct from p_id and d.cancelled_at is null
      and d.starts_at < p_ends_at and d.ends_at > p_starts_at
  ) then
    raise exception 'This overlaps existing aircraft downtime. Edit the existing block or choose a different time.'
      using errcode = '23P01';
  end if;

  if exists (
    select 1 from public.trial_flight_vouchers v
    where v.held_aircraft_id=p_aircraft_id and v.checkout_intent='book_now' and v.payment_status='pending'
      and v.hold_expires_at > statement_timestamp()
      and v.held_start_time < p_ends_at and v.held_end_time > p_starts_at
  ) then
    raise exception 'A voucher checkout is holding this aircraft. Try again when the hold ends.' using errcode = '23P01';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id',b.id,'starts_at',b.start_time,'ends_at',b.end_time)
                          order by b.start_time,b.id),'[]'::jsonb)
  into v_conflicts
  from public.bookings b
  where b.aircraft_id=p_aircraft_id and b.deleted_at is null
    and b.status in ('confirmed','pending_approval','pending_supervision')
    and b.end_time > statement_timestamp()
    and b.start_time < p_ends_at and b.end_time > p_starts_at;
  if exists (
    select 1 from jsonb_array_elements(v_conflicts) booking
    where not coalesce((booking->>'id')::uuid = any(p_acknowledged_booking_ids), false)
  ) then
    return jsonb_build_object('conflicts',v_conflicts);
  end if;

  if p_id is null then
    insert into public.aircraft_downtime(aircraft_id,starts_at,ends_at,label)
    values(p_aircraft_id,p_starts_at,p_ends_at,v_label) returning * into v_saved;
  else
    update public.aircraft_downtime set starts_at=p_starts_at, ends_at=p_ends_at,
      label=v_label, updated_at=clock_timestamp() where id=p_id returning * into v_saved;
  end if;

  insert into public.aircraft_downtime_history(downtime_id,actor_id,action,previous,current)
  values(v_saved.id,v_actor,case when p_id is null then 'created' else 'updated' end,
    case when p_id is not null then to_jsonb(v_previous) end, to_jsonb(v_saved));
  return jsonb_build_object('block',to_jsonb(v_saved));
end;
$$;

create function public.cancel_aircraft_downtime(p_id uuid, p_expected_updated_at timestamptz)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := auth.uid();
  v_aircraft uuid;
  v_previous public.aircraft_downtime%rowtype;
  v_saved public.aircraft_downtime%rowtype;
begin
  if v_actor is null or not public.current_user_has_full_portal_access() or not public.current_user_has_staff_role() then
    raise exception 'Only staff can manage aircraft downtime.' using errcode = '42501';
  end if;
  select aircraft_id into v_aircraft from public.aircraft_downtime where id=p_id;
  if v_aircraft is null then
    raise exception 'This downtime is no longer available.' using errcode = '40001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('aircraft:' || v_aircraft::text, 0));
  select * into v_previous from public.aircraft_downtime where id=p_id and cancelled_at is null for update;
  if not found or v_previous.updated_at is distinct from p_expected_updated_at then
    raise exception 'This downtime has changed. Reopen it and try again.' using errcode = '40001';
  end if;
  update public.aircraft_downtime set cancelled_at=clock_timestamp(), updated_at=clock_timestamp()
  where id=p_id returning * into v_saved;
  insert into public.aircraft_downtime_history(downtime_id,actor_id,action,previous,current)
  values(p_id,v_actor,'cancelled',to_jsonb(v_previous),to_jsonb(v_saved));
end;
$$;

revoke all on function public.save_aircraft_downtime(uuid,timestamptz,timestamptz,text,uuid,timestamptz,uuid[]),
  public.cancel_aircraft_downtime(uuid,timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.save_aircraft_downtime(uuid,timestamptz,timestamptz,text,uuid,timestamptz,uuid[]),
  public.cancel_aircraft_downtime(uuid,timestamptz) to authenticated;

insert into private.function_permission_manifest
 (signature,function_name,classification,allowed_roles,security_definer,fixed_search_path,rationale,reviewed_at)
values
 ('public.save_aircraft_downtime(p_aircraft_id uuid, p_starts_at timestamp with time zone, p_ends_at timestamp with time zone, p_label text, p_id uuid, p_expected_updated_at timestamp with time zone, p_acknowledged_booking_ids uuid[])',
  'save_aircraft_downtime','authenticated_self_service',array['authenticated']::text[],true,true,'Staff gate, conflict acknowledgement and audited aircraft downtime writes.',date '2026-12-02'),
 ('public.cancel_aircraft_downtime(p_id uuid, p_expected_updated_at timestamp with time zone)',
  'cancel_aircraft_downtime','authenticated_self_service',array['authenticated']::text[],true,true,'Staff gate, concurrency check and audited aircraft downtime cancellation.',date '2026-12-02');

CREATE OR REPLACE FUNCTION public.find_next_available_slots(p_after timestamp with time zone DEFAULT now(), p_duration_minutes integer DEFAULT 120, p_search_days integer DEFAULT 30, p_aircraft_ids uuid[] DEFAULT NULL::uuid[], p_instructor_ids uuid[] DEFAULT NULL::uuid[], p_location_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 8)
 RETURNS TABLE(slot_start timestamp with time zone, slot_end timestamp with time zone, aircraft_id uuid, aircraft_registration text, aircraft_description text, instructor_id uuid, instructor_name text, location_id uuid, location_name text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_location_id uuid;
  v_location_name text;
  v_local_start timestamp;
  v_candidate_start timestamptz;
  v_candidate_end timestamptz;
  v_match record;
  v_match_limit integer := least(greatest(p_limit, 1), 20);
  v_match_count integer := 0;
begin
  if auth.uid() is null and auth.role() <> 'service_role' then
    raise exception 'Authentication required';
  end if;
  if p_duration_minutes < 15 or p_duration_minutes > 480 then
    raise exception 'Duration must be between 15 minutes and 8 hours';
  end if;
  if p_search_days < 1 or p_search_days > 90 then
    raise exception 'Search range must be between 1 and 90 days';
  end if;

  select l.id, l.name
    into v_location_id, v_location_name
  from public.duty_clock_locations l
  where l.is_active
    and (p_location_id is null or l.id = p_location_id)
  order by
    case when p_location_id is not null and l.id = p_location_id then 0 else 1 end,
    l.is_primary desc,
    l.name
  limit 1;

  if v_location_id is null then
    return;
  end if;

  -- Search chronologically and stop as soon as the requested number of matches
  -- is found. The previous cross-product built and sorted every slot, aircraft
  -- and instructor combination for the whole range before applying LIMIT.
  for v_local_start in
    select generated
    from generate_series(
      date_trunc('day', p_after at time zone 'Australia/Sydney') + interval '6 hours',
      date_trunc('day', p_after at time zone 'Australia/Sydney')
        + make_interval(days => p_search_days - 1) + interval '20 hours',
      interval '15 minutes'
    ) generated
    where generated::time >= time '06:00'
      and generated::time + make_interval(mins => p_duration_minutes) <= time '20:00'
  loop
    v_candidate_start := v_local_start at time zone 'Australia/Sydney';
    v_candidate_end := (v_local_start + make_interval(mins => p_duration_minutes))
      at time zone 'Australia/Sydney';

    if v_candidate_start < p_after then
      continue;
    end if;

    for v_match in
      with eligible_instructors as materialized (
        select u.id, u.name
        from public.users u
        where coalesce(u.is_active, true)
          and (p_instructor_ids is null or u.id = any(p_instructor_ids))
          and exists (
            select 1
            from public.user_roles ur
            where ur.user_id = u.id
              and ur.role in ('instructor', 'senior_instructor', 'admin')
          )
          and public.instructor_available_at_location_for_slot(
            u.id,
            v_candidate_start,
            v_candidate_end,
            v_location_id
          )
      )
      select
        a.id as aircraft_id,
        a.registration,
        concat_ws(' ', a.make, a.model) as aircraft_description,
        i.id as instructor_id,
        i.name as instructor_name
      from public.aircraft a
      cross join eligible_instructors i
      where a.status = 'serviceable'
        and private.aircraft_downtime_label(a.id, v_candidate_start, v_candidate_end) is null
        and (a.id <> '00000000-0000-4000-8000-000000000001'::uuid or a.private_booking_enabled)
        and not coalesce(a.is_archived, false)
        and (p_aircraft_ids is null or a.id = any(p_aircraft_ids))
        and not exists (
          select 1
          from public.bookings b
          where b.deleted_at is null
            and b.status not in ('cancelled', 'no-show')
            and b.start_time < v_candidate_end
            and b.end_time > v_candidate_start
            and (
              (b.aircraft_id = a.id and a.id <> '00000000-0000-4000-8000-000000000001'::uuid)
              or b.instructor_id = i.id
            )
        )
      order by a.registration, i.name
      limit v_match_limit - v_match_count
    loop
      slot_start := v_candidate_start;
      slot_end := v_candidate_end;
      aircraft_id := v_match.aircraft_id;
      aircraft_registration := v_match.registration;
      aircraft_description := v_match.aircraft_description;
      instructor_id := v_match.instructor_id;
      instructor_name := v_match.instructor_name;
      location_id := v_location_id;
      location_name := v_location_name;
      return next;

      v_match_count := v_match_count + 1;
      if v_match_count >= v_match_limit then
        return;
      end if;
    end loop;
  end loop;
end;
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

CREATE OR REPLACE FUNCTION private.scholarship_slot_problem(s scholarship_slots, p_exclude uuid DEFAULT NULL::uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_location uuid; v_b public.bookings; v_medical jsonb; v_part record;
begin
  if not s.enabled or s.start_time <= now() then return 'This time slot is closed.'; end if;
  if exists(select 1 from public.scholarship_registrations r where r.slot_id=s.id and r.status='confirmed' and r.id is distinct from p_exclude) then return 'This time slot has already been booked.'; end if;
  select id into v_location from public.duty_clock_locations where is_active and lower(name)='bendigo' limit 1;
  if not exists(select 1 from public.aircraft where id=s.aircraft_id and status='serviceable' and not is_archived and not maintenance_grounded and id <> '00000000-0000-4000-8000-000000000001'::uuid) then return 'The assigned aircraft is unavailable.'; end if;
  if private.aircraft_downtime_label(s.aircraft_id, s.start_time + interval '45 minutes', s.start_time + interval '105 minutes') is not null
    then return 'The assigned aircraft is unavailable.'; end if;
  for v_part in select s.ground_instructor_id instructor_id,s.start_time starts,s.start_time+interval '45 minutes' ends
    union all select s.flight_instructor_id,s.start_time+interval '45 minutes',s.start_time+interval '105 minutes'
  loop
    if not exists(select 1 from public.users u where u.id=v_part.instructor_id and u.is_active and
      (u.role in ('instructor','senior_instructor') or exists(select 1 from public.user_roles ur where ur.user_id=u.id and ur.role in ('instructor','senior_instructor')))) then return 'Select an active instructor for each component.'; end if;
    if not public.instructor_available_at_location_for_slot(v_part.instructor_id,v_part.starts,v_part.ends,v_location) then return 'An instructor is unavailable or rostered at another location.'; end if;
  end loop;
  if exists(select 1 from public.bookings b where b.deleted_at is null and b.status in ('confirmed','pending_approval','pending_supervision') and not coalesce(b.has_conflict,false)
    and not exists(select 1 from public.scholarship_registrations r where r.id=p_exclude and b.id in (r.ground_booking_id,r.flight_booking_id))
    and ((b.instructor_id=s.ground_instructor_id and b.start_time<s.start_time+interval '45 minutes' and b.end_time>s.start_time)
      or ((b.instructor_id=s.flight_instructor_id or b.aircraft_id=s.aircraft_id) and b.start_time<s.start_time+interval '105 minutes' and b.end_time>s.start_time+interval '45 minutes'))) then return 'An instructor or aircraft already has a booking during this time.'; end if;
  v_b.booking_kind:='flight'; v_b.is_guest_booking:=true; v_b.instructor_id:=s.flight_instructor_id; v_b.aircraft_id:=s.aircraft_id;
  v_medical:=private.booking_licence_medical_results(v_b,s.start_time+interval '45 minutes',s.start_time+interval '105 minutes');
  if v_medical->'instructor'->>'eligible'='false' then return 'The flight instructor does not meet the aircraft licence/medical requirements for this date.'; end if;
  return null;
end $function$;

select private.assert_function_permission_manifest();
