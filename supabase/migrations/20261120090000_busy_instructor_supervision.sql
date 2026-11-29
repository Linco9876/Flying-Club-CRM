-- Busy periods block teaching but preserve ordinary rostered supervision.
alter table public.instructor_absences add column available_for_supervision boolean not null default false;
comment on column public.instructor_absences.available_for_supervision is 'Busy with other work: unavailable for lessons, but may supervise within normal authorisation, roster and duty limits.';

CREATE OR REPLACE FUNCTION private.instructor_roster_available_for_slot(p_instructor_id uuid, p_start_time timestamp with time zone, p_end_time timestamp with time zone, p_for_supervision boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_local_start timestamp;
  v_local_end timestamp;
  v_slot_date date;
  v_day_of_week integer;
  v_schedule record;
  v_start_time time;
  v_end_time time;
BEGIN
  IF p_instructor_id IS NULL OR p_start_time IS NULL OR p_end_time IS NULL OR p_end_time <= p_start_time THEN
    RETURN false;
  END IF;

  v_local_start := p_start_time AT TIME ZONE 'Australia/Sydney';
  v_local_end := p_end_time AT TIME ZONE 'Australia/Sydney';

  IF v_local_start::date IS DISTINCT FROM v_local_end::date THEN
    RETURN false;
  END IF;

  v_slot_date := v_local_start::date;
  v_day_of_week := extract(dow from v_slot_date)::integer;
  v_start_time := v_local_start::time;
  v_end_time := v_local_end::time;

  IF EXISTS (
    SELECT 1
    FROM public.instructor_absences a
    WHERE (a.user_id = p_instructor_id OR a.instructor_id = p_instructor_id)
      AND (NOT p_for_supervision OR NOT a.available_for_supervision)
      AND v_slot_date >= a.start_date
      AND v_slot_date <= a.end_date
      AND (a.start_time IS NULL OR a.end_time IS NULL OR (v_start_time < a.end_time AND v_end_time > a.start_time))
  ) THEN
    RETURN false;
  END IF;

  SELECT * INTO v_schedule
  FROM public.instructor_schedule_changes c
  WHERE (c.user_id = p_instructor_id OR c.instructor_id = p_instructor_id)
    AND c.day_of_week = v_day_of_week
    AND coalesce(c.effective_from, c.change_date) <= v_slot_date
  ORDER BY coalesce(c.effective_from, c.change_date) DESC
  LIMIT 1;

  IF NOT FOUND THEN
    SELECT * INTO v_schedule
    FROM public.instructor_weekly_schedules s
    WHERE (s.user_id = p_instructor_id OR s.instructor_id = p_instructor_id)
      AND s.day_of_week = v_day_of_week
    LIMIT 1;
  END IF;

  IF NOT FOUND OR v_schedule.is_available IS NOT TRUE THEN
    RETURN false;
  END IF;

  IF v_schedule.start_time IS NOT NULL AND v_schedule.end_time IS NOT NULL AND v_start_time >= v_schedule.start_time AND v_end_time <= v_schedule.end_time THEN
    RETURN true;
  END IF;

  IF coalesce(v_schedule.afternoon_start_time, v_schedule.start_time_2) IS NOT NULL
    AND coalesce(v_schedule.afternoon_end_time, v_schedule.end_time_2) IS NOT NULL
    AND v_start_time >= coalesce(v_schedule.afternoon_start_time, v_schedule.start_time_2)
    AND v_end_time <= coalesce(v_schedule.afternoon_end_time, v_schedule.end_time_2)
  THEN
    RETURN true;
  END IF;

  RETURN false;
END;
$function$;

revoke all on function private.instructor_roster_available_for_slot(uuid,timestamptz,timestamptz,boolean) from public;

create or replace function public.trial_voucher_instructor_available_for_slot(p_instructor_id uuid,p_start_time timestamptz,p_end_time timestamptz) returns boolean language sql stable security definer set search_path=public,pg_temp as $$ select private.instructor_roster_available_for_slot(p_instructor_id,p_start_time,p_end_time,false); $$;

create or replace function public.supervisor_roster_available_for_slot(p_instructor_id uuid,p_start_time timestamptz,p_end_time timestamptz) returns boolean language sql stable security definer set search_path=public,pg_temp as $$ select private.instructor_roster_available_for_slot(p_instructor_id,p_start_time,p_end_time,true); $$;
revoke all on function public.supervisor_roster_available_for_slot(uuid,timestamptz,timestamptz) from public,anon;
grant execute on function public.supervisor_roster_available_for_slot(uuid,timestamptz,timestamptz) to authenticated,service_role;

CREATE OR REPLACE FUNCTION private.supervisor_available_at_location_for_slot(p_instructor_id uuid, p_start_time timestamp with time zone, p_end_time timestamp with time zone, p_location_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_roster_location_id uuid;
begin
  if not public.supervisor_roster_available_for_slot(
    p_instructor_id,
    p_start_time,
    p_end_time
  ) then
    return false;
  end if;

  if p_location_id is null then
    return true;
  end if;

  v_roster_location_id := public.instructor_roster_location_for_slot(
    p_instructor_id,
    p_start_time,
    p_end_time
  );
  return v_roster_location_id is null or v_roster_location_id = p_location_id;
end;
$function$;

revoke all on function private.supervisor_available_at_location_for_slot(uuid,timestamptz,timestamptz,uuid) from public;

CREATE OR REPLACE FUNCTION public.find_available_supervisor(p_trainee_instructor_id uuid, p_start timestamp with time zone, p_end timestamp with time zone, p_location text DEFAULT 'Bendigo'::text, p_activity_type text DEFAULT 'flight'::text, p_exclude_booking_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(
    (
      select commitment.supervising_instructor_id
      from public.booking_supervision_commitments commitment
      where commitment.booking_id = p_exclude_booking_id
        and commitment.status = 'accepted'
        and commitment.booking_instructor_id = p_trainee_instructor_id
        and commitment.covered_start = p_start
        and commitment.covered_end = p_end
        and lower(commitment.booking_location) = lower(coalesce(p_location, 'Bendigo'))
        and lower(commitment.activity_type) = lower(coalesce(p_activity_type, 'flight'))
        and private.manual_supervisor_available_for_slot(
          commitment.supervising_instructor_id,
          p_trainee_instructor_id,
          p_start,
          p_end,
          p_location,
          p_activity_type,
          p_exclude_booking_id
        )
      order by commitment.accepted_at desc
      limit 1
    ),
    case when exists (
      select 1 from public.bookings booking
      where booking.id = p_exclude_booking_id
        and booking.supervising_instructor_id is not null
    ) then (
      -- An assignment is a person's responsibility, not a fresh roster suggestion.
      -- Only a validated explicit commitment above may replace that person.
      -- If an edit would make them supervise themselves, leave the booking
      -- pending for manual allocation instead of choosing another person.
      select nullif(booking.supervising_instructor_id, p_trainee_instructor_id)
      from public.bookings booking where booking.id = p_exclude_booking_id
    ) else (
      select authorisation.instructor_id
      from public.senior_instructor_authorisations authorisation
      where authorisation.is_active
        and authorisation.instructor_id <> p_trainee_instructor_id
        and (
          p_end < now()
          or authorisation.effective_from <= (
            p_start at time zone 'Australia/Sydney'
          )::date
        )
        and (
          authorisation.effective_to is null
          or authorisation.effective_to >= (
            p_end at time zone 'Australia/Sydney'
          )::date
        )
        and (
          authorisation.qualification_expires_on is null
          or authorisation.qualification_expires_on >= (
            p_end at time zone 'Australia/Sydney'
          )::date
        )
        and (
          authorisation.remote_supervision_allowed
          or cardinality(authorisation.locations) = 0
          or p_location = any(authorisation.locations)
        )
        and (
          cardinality(authorisation.activity_types) = 0
          or p_activity_type = any(authorisation.activity_types)
        )
        and exists (
          select 1
          from public.duty_clock_locations location
          where location.is_active
            and lower(location.name) = lower(p_location)
            and (
              private.supervisor_available_at_location_for_slot(
                authorisation.instructor_id,
                p_start,
                p_end,
                location.id
              )
              or location.id = any(
                public.supervisor_roster_locations_for_slot(
                  authorisation.instructor_id,
                  p_start,
                  p_end
                )
              )
            )
        )
        and public.supervisor_roster_available_for_slot(
          authorisation.instructor_id,
          p_start,
          p_end
        )
        and (
          public.assess_instructor_duty_booking(
            authorisation.instructor_id,
            p_start,
            p_end,
            p_exclude_booking_id
          )->>'result'
        ) is distinct from 'warning'
        and private.supervision_capacity_available_for_slot(
          authorisation.instructor_id,
          p_trainee_instructor_id,
          p_start,
          p_end,
          p_exclude_booking_id,
          authorisation.maximum_concurrent
        )
      order by authorisation.priority, authorisation.instructor_id
      limit 1
    ) end
  );
$function$;


CREATE OR REPLACE FUNCTION public.supervisor_available_for_slot(p_supervisor_id uuid, p_start timestamp with time zone, p_end timestamp with time zone, p_exclude_booking_id uuid DEFAULT NULL::uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_maximum integer;
  v_count integer;
  v_duty_assessment jsonb;
begin
  select authorisation.maximum_concurrent
  into v_maximum
  from public.senior_instructor_authorisations authorisation
  where authorisation.instructor_id = p_supervisor_id
    and authorisation.is_active
    and (
      p_end < now()
      or authorisation.effective_from <= (p_start at time zone 'Australia/Sydney')::date
    )
    and (
      authorisation.effective_to is null
      or authorisation.effective_to >= (p_end at time zone 'Australia/Sydney')::date
    )
    and (
      authorisation.qualification_expires_on is null
      or authorisation.qualification_expires_on >= (p_end at time zone 'Australia/Sydney')::date
    );

  if not found then
    return false;
  end if;

  if not public.supervisor_roster_available_for_slot(
    p_supervisor_id,
    p_start,
    p_end
  ) then
    return false;
  end if;

  v_duty_assessment := public.assess_instructor_duty_booking(
    p_supervisor_id,
    p_start,
    p_end,
    p_exclude_booking_id
  );
  if v_duty_assessment->>'result' = 'warning' then
    return false;
  end if;

  select count(distinct booking.instructor_id)
  into v_count
  from public.bookings booking
  where booking.supervising_instructor_id = p_supervisor_id
    and booking.instructor_id is not null
    and booking.id is distinct from p_exclude_booking_id
    and booking.deleted_at is null
    and booking.status not in ('cancelled', 'no-show')
    and booking.supervision_status in ('assigned', 'acknowledged')
    and booking.start_time < p_end
    and booking.end_time > p_start;

  return v_count < v_maximum;
end;
$function$;

create or replace function private.validate_busy_supervision_period() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if new.available_for_supervision and not exists (
 select 1 from public.senior_instructor_authorisations a where a.instructor_id=coalesce(new.user_id,new.instructor_id) and a.is_active
 and a.effective_from<=new.start_date and (a.effective_to is null or a.effective_to>=new.end_date)
 and (a.qualification_expires_on is null or a.qualification_expires_on>=new.end_date)
 ) then raise exception 'Busy with supervision requires an active supervision authorisation covering these dates.'; end if;
 return new;
end $$;
revoke all on function private.validate_busy_supervision_period() from public;
create trigger validate_busy_supervision_period before insert or update of available_for_supervision,start_date,end_date,user_id,instructor_id on public.instructor_absences for each row execute function private.validate_busy_supervision_period();

