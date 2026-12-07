\set ON_ERROR_STOP on
begin;

create schema private;
create table public.duty_clock_locations (
  id uuid primary key,
  name text not null,
  latitude double precision not null,
  longitude double precision not null,
  is_active boolean not null,
  is_primary boolean not null
);
create table public.instructor_weekly_schedules (
  instructor_id uuid,
  user_id uuid,
  day_of_week integer,
  is_available boolean,
  start_time time,
  end_time time,
  afternoon_start_time time,
  afternoon_end_time time,
  start_time_2 time,
  end_time_2 time,
  location_id uuid references public.duty_clock_locations(id)
);
create table public.instructor_schedule_changes (
  like public.instructor_weekly_schedules,
  effective_from date,
  change_date date
);
create table public.instructor_absences (
  instructor_id uuid,
  user_id uuid,
  start_date date,
  end_date date,
  start_time time,
  end_time time,
  available_for_supervision boolean not null default false
);

insert into public.duty_clock_locations values
  ('00000000-0000-0000-0000-000000000001', 'Bendigo', -36.7391667, 144.3297222, true, true),
  ('00000000-0000-0000-0000-000000000002', 'Warrnambool', -38.04, 142.45, true, false);
insert into public.instructor_weekly_schedules
  (user_id, day_of_week, is_available, start_time, end_time, start_time_2, end_time_2)
values ('00000000-0000-0000-0000-000000000003', 0, true, '09:00', '12:00', '13:00', '17:00');

\ir ../../supabase/migrations/20261208000000_daylight_instructor_rosters.sql

do $$
declare
  instructor uuid := '00000000-0000-0000-0000-000000000003';
  away_location uuid := '00000000-0000-0000-0000-000000000002';
begin
  if not private.instructor_roster_available_for_slot(instructor, '2026-06-21 13:00+10', '2026-06-21 17:00+10', false)
    or private.instructor_roster_available_for_slot(instructor, '2026-06-21 12:00+10', '2026-06-21 13:00+10', false)
  then
    raise exception 'Existing split hours must survive the migration';
  end if;

  update public.instructor_weekly_schedules set daylight_hours = true;
  -- Both endpoints match the calendar solar calculation, in winter and in daylight saving time.
  if not private.instructor_roster_available_for_slot(instructor, '2026-06-21 07:35+10', '2026-06-21 17:14+10', false)
    or private.instructor_roster_available_for_slot(instructor, '2026-06-21 07:34+10', '2026-06-21 08:30+10', false)
    or private.instructor_roster_available_for_slot(instructor, '2026-06-21 16:15+10', '2026-06-21 17:15+10', true)
    or not private.instructor_roster_available_for_slot(instructor, '2026-12-20 06:00+11', '2026-12-20 20:40+11', true)
    or private.instructor_roster_available_for_slot(instructor, '2026-12-20 05:59+11', '2026-12-20 07:00+11', false)
    or private.instructor_roster_available_for_slot(instructor, '2026-12-20 20:00+11', '2026-12-20 20:41+11', false)
    or private.instructor_roster_available_for_slot(instructor, '2026-12-20 20:00+11', '2026-12-21 07:00+11', false)
  then
    raise exception 'Daylight must use local sunrise and sunset inclusively on the rostered date';
  end if;

  insert into public.instructor_absences
    (user_id, start_date, end_date, start_time, end_time, available_for_supervision)
  values (instructor, '2026-12-20', '2026-12-20', '09:00', '10:00', true);

  if private.instructor_roster_available_for_slot(instructor, '2026-12-20 09:00+11', '2026-12-20 10:00+11', false)
    or not private.instructor_roster_available_for_slot(instructor, '2026-12-20 09:00+11', '2026-12-20 10:00+11', true)
  then
    raise exception 'Daylight hours must respect the existing Busy distinction';
  end if;

  update public.instructor_absences set available_for_supervision = false;
  if private.instructor_roster_available_for_slot(instructor, '2026-12-20 09:00+11', '2026-12-20 10:00+11', true) then
    raise exception 'Time off must still block supervision';
  end if;

  insert into public.instructor_schedule_changes
    (user_id, day_of_week, effective_from, is_available, daylight_hours, start_time, end_time, location_id)
  values
    (instructor, 0, '2026-12-27', true, true, '09:00', '17:00', away_location),
    (instructor, 0, '2027-01-03', false, true, '09:00', '17:00', away_location);

  if private.instructor_roster_available_for_slot(instructor, '2026-12-27 06:06+11', '2026-12-27 07:00+11', false)
    or not private.instructor_roster_available_for_slot(instructor, '2026-12-27 06:07+11', '2026-12-27 20:55+11', false)
    or private.instructor_roster_available_for_slot(instructor, '2027-01-03 10:00+11', '2027-01-03 11:00+11', false)
  then
    raise exception 'Effective changes must replace the weekly availability and use their own location';
  end if;

  if has_function_privilege('authenticated', 'private.roster_solar_event_minute(date,double precision,double precision,boolean)', 'execute') then
    raise exception 'The solar helper must be private';
  end if;
end;
$$;

rollback;
