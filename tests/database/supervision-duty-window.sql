-- Run in a disposable empty PostgreSQL database.
\set ON_ERROR_STOP on
begin;
create schema private;
create table public.booking_rules_settings (
 updated_at timestamptz, fatigue_rules_enabled boolean, fatigue_min_rest_hours numeric,
 fatigue_late_finish_time time, fatigue_early_start_time time,
 fatigue_include_supervision boolean, fatigue_max_duty_hours_per_day numeric,
 fatigue_max_flight_hours_per_day numeric, fatigue_max_late_finishes_7_days integer
);
insert into public.booking_rules_settings values(now(),true,12,'22:00','07:00',true,10,7,3);
create table public.bookings (
 id uuid,instructor_id uuid,supervising_instructor_id uuid,start_time timestamptz,end_time timestamptz,
 deleted_at timestamptz,status text,has_conflict boolean,supervision_status text
);
create table public.duty_periods (
 instructor_id uuid,status text,entry_source text,actual_start timestamptz,planned_start timestamptz,
 actual_end timestamptz,planned_end timestamptz,flight_minutes integer,duty_date date
);
create table public.test_duty_windows(duty_date date,starts_at timestamptz,ends_at timestamptz);
create function private.instructor_duty_windows(uuid,timestamptz,timestamptz,timestamptz,uuid)
returns table(duty_date date,starts_at timestamptz,ends_at timestamptz) language sql stable as $$
 select * from public.test_duty_windows where starts_at < $3 and ends_at > $2;
$$;
create function public.casa_appendix_6_fdp_limit_hours(timestamptz) returns numeric language sql as $$select 10::numeric$$;
create function private.assert_function_permission_manifest() returns void language sql as $$select$$;
\ir ../../supabase/migrations/20260913090000_avoid_double_supervision_duty_allowance.sql

-- Existing duty finishes at 17:30; the 08:00 flight requires supervision from 07:30.
insert into public.test_duty_windows values('2026-09-14','2026-09-14T08:00+10','2026-09-14T17:30+10');
do $$
declare u uuid:='00000000-0000-0000-0000-000000000001'; a jsonb;
begin
 a:=private.assess_instructor_duty_booking_span_base(u,'2026-09-14T07:30+10','2026-09-14T10:00+10',null,true);
 if (a->>'forecastDutyHours')::numeric <> 10 then raise exception 'Coverage must be counted once: %',a; end if;
 if not private.supervisor_duty_available_for_slot(u,'2026-09-14T07:30+10','2026-09-14T10:00+10',null) then raise exception 'Valid 10-hour supervision rejected'; end if;
 a:=private.assess_instructor_duty_booking_span_base(u,'2026-09-14T07:30+10','2026-09-14T10:00+10',null);
 if (a->>'forecastDutyHours')::numeric <> 10.5 then raise exception 'Normal booking preparation changed: %',a; end if;
 if private.supervisor_duty_available_for_slot(u,'2026-09-14T07:29+10','2026-09-14T10:00+10',null) then raise exception 'Actual duty overrun must still fail'; end if;
 if private.supervisor_duty_available_for_slot(u,'2026-09-14T10:00+10','2026-09-14T10:00+10',null) then raise exception 'Invalid window must fail'; end if;
end $$;

-- Short coverage windows must not be shortened to compensate for padding.
delete from public.test_duty_windows;
do $$
declare a jsonb;
begin
 a:=private.assess_instructor_duty_booking_span_base('00000000-0000-0000-0000-000000000001','2026-09-14T08:00+10','2026-09-14T08:15+10',null,true);
 if (a->>'forecastDutyHours')::numeric <> 0.25 then raise exception 'Short coverage changed: %',a; end if;
end $$;

-- Recorded flight and rest limits are still enforced.
insert into public.duty_periods values('00000000-0000-0000-0000-000000000001','completed','manual','2026-09-14T07:00+10',null,'2026-09-14T08:00+10',null,6060,'2026-09-14');
do $$
declare a jsonb; b jsonb;
begin
 a:=private.assess_instructor_duty_booking_span_base('00000000-0000-0000-0000-000000000001','2026-09-14T08:00+10','2026-09-14T10:00+10',null,true);
 b:=private.assess_instructor_duty_booking_span_base('00000000-0000-0000-0000-000000000001','2026-09-14T08:00+10','2026-09-14T10:00+10',null,false);
 if a->>'dutyTimeSource' <> 'duty-clock' or a->>'forecastStart' <> b->>'forecastStart' or a->>'forecastEnd' <> b->>'forecastEnd' then raise exception 'Recorded-clock behavior changed'; end if;
 if private.supervisor_duty_available_for_slot('00000000-0000-0000-0000-000000000001','2026-09-14T08:00+10','2026-09-14T10:00+10',null) then raise exception 'Recorded-flight limit bypassed'; end if;
end $$;
delete from public.duty_periods;
insert into public.test_duty_windows values('2026-09-13','2026-09-13T16:00+10','2026-09-13T23:00+10');
do $$
begin
 if private.supervisor_duty_available_for_slot('00000000-0000-0000-0000-000000000001','2026-09-14T08:00+10','2026-09-14T10:00+10',null) then raise exception 'Rest limit bypassed'; end if;
end $$;
rollback;
