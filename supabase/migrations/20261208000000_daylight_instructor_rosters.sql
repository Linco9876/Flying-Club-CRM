alter table public.instructor_weekly_schedules
  add column daylight_hours boolean not null default false;

alter table public.instructor_schedule_changes
  add column daylight_hours boolean not null default false;

-- Keep the solar event calculation aligned with functions/_shared/calendarDaylight.ts.
create function private.roster_solar_event_minute(
  p_date date,
  p_latitude double precision,
  p_longitude double precision,
  p_is_sunrise boolean
)
returns integer
language plpgsql
stable
strict
set search_path = pg_catalog
as $$
declare
  v_longitude_hour double precision := p_longitude / 15;
  v_approximate_time double precision;
  v_mean_anomaly double precision;
  v_true_longitude double precision;
  v_right_ascension double precision;
  v_sin_declination double precision;
  v_cos_declination double precision;
  v_cos_hour_angle double precision;
  v_hour_angle double precision;
  v_utc_hour double precision;
  v_utc_noon timestamp := p_date + time '12:00';
  v_offset_minutes integer;
begin
  if p_latitude not between -90 and 90 or p_longitude not between -180 and 180 then
    return null;
  end if;

  v_approximate_time := extract(doy from p_date) +
    ((case when p_is_sunrise then 6 else 18 end) - v_longitude_hour) / 24;
  v_mean_anomaly := 0.9856 * v_approximate_time - 3.289;
  v_true_longitude := v_mean_anomaly
    + 1.916 * sin(radians(v_mean_anomaly))
    + 0.020 * sin(radians(2 * v_mean_anomaly))
    + 282.634;
  v_true_longitude := v_true_longitude - 360 * floor(v_true_longitude / 360);

  v_right_ascension := degrees(atan(0.91764 * tan(radians(v_true_longitude))));
  v_right_ascension := v_right_ascension - 360 * floor(v_right_ascension / 360);
  v_right_ascension := (
    v_right_ascension + 90 * (floor(v_true_longitude / 90) - floor(v_right_ascension / 90))
  ) / 15;

  v_sin_declination := 0.39782 * sin(radians(v_true_longitude));
  v_cos_declination := cos(asin(v_sin_declination));
  v_cos_hour_angle := (
    cos(radians(90.833::double precision)) - v_sin_declination * sin(radians(p_latitude))
  ) / (v_cos_declination * cos(radians(p_latitude)));

  if v_cos_hour_angle not between -1 and 1 then
    return null;
  end if;

  v_hour_angle := degrees(acos(v_cos_hour_angle));
  if p_is_sunrise then
    v_hour_angle := 360 - v_hour_angle;
  end if;

  v_utc_hour := v_hour_angle / 15 + v_right_ascension -
    0.06571 * v_approximate_time - 6.622 - v_longitude_hour;
  v_utc_hour := v_utc_hour - 24 * floor(v_utc_hour / 24);
  v_offset_minutes := extract(epoch from (
    (v_utc_noon at time zone 'UTC' at time zone 'Australia/Sydney') - v_utc_noon
  )) / 60;
  return mod(mod(floor(v_utc_hour * 60 + 0.5)::integer + v_offset_minutes, 1440) + 1440, 1440);
end;
$$;

revoke all on function private.roster_solar_event_minute(date, double precision, double precision, boolean)
  from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.instructor_roster_available_for_slot(p_instructor_id uuid, p_start_time timestamp with time zone, p_end_time timestamp with time zone, p_for_supervision boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_local_start timestamp;
  v_local_end timestamp;
  v_slot_date date;
  v_day_of_week integer;
  v_schedule record;
  v_start_time time;
  v_end_time time;
  v_location public.duty_clock_locations%rowtype;
  v_sunrise integer;
  v_sunset integer;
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

  IF v_schedule.daylight_hours THEN
    SELECT l.* INTO v_location
    FROM public.duty_clock_locations l
    WHERE l.is_active AND (v_schedule.location_id IS NULL OR l.id = v_schedule.location_id)
    ORDER BY l.is_primary DESC, l.name
    LIMIT 1;

    IF NOT FOUND THEN
      RETURN false;
    END IF;

    v_sunrise := private.roster_solar_event_minute(v_slot_date, v_location.latitude, v_location.longitude, true);
    v_sunset := private.roster_solar_event_minute(v_slot_date, v_location.latitude, v_location.longitude, false);
    RETURN coalesce(
      v_start_time >= time '00:00' + make_interval(mins => v_sunrise)
      AND v_end_time <= time '00:00' + make_interval(mins => v_sunset),
      false
    );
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
