-- Run in a disposable database. Load the production booking and reconciliation
-- triggers, with the same minimal availability fixtures used for booking tests.
\set ON_ERROR_STOP on
\ir private-aircraft-fixture.sql

alter table public.bookings add column ground_session_logged boolean default false;
create table public.instructor_weekly_schedules (id uuid);
create table public.instructor_schedule_changes (id uuid);
create table public.instructor_absences (id uuid);
create function private.supervisor_available_at_location_for_slot(uuid, timestamptz, timestamptz, uuid)
returns boolean language sql as $$ select true $$;
create function private.aircraft_downtime_label(uuid, timestamptz, timestamptz)
returns text language sql as $$ select null::text $$;
update public.calendar_settings set conflict_rules = 'waitlist';

\ir ../../supabase/migrations/20260901090000_automatically_promote_resource_waitlist.sql

-- Reproduce a stale flag left by the previous policy.
insert into public.bookings (id, instructor_id, booking_kind, start_time, end_time)
values
  ('10000000-0000-4000-8000-000000000011', '20000000-0000-4000-8000-000000000001', 'flight', now() - interval '4 hours', now() - interval '1 hour'),
  ('10000000-0000-4000-8000-000000000012', '20000000-0000-4000-8000-000000000001', 'ground', now() - interval '2 hours', now() - interval '1 hour');

update public.bookings set end_time = (select start_time from public.bookings where id = '10000000-0000-4000-8000-000000000012')
where id = '10000000-0000-4000-8000-000000000011';

do $$
begin
  if not (select has_conflict from public.bookings where id = '10000000-0000-4000-8000-000000000012') then
    raise exception 'Expected the old reconciler to leave the ended ground session waitlisted';
  end if;
end;
$$;

\ir ../../supabase/migrations/20261222051500_reconcile_ended_ground_session_waitlist.sql

do $$
begin
  if not exists (
    select 1 from public.bookings
    where id = '10000000-0000-4000-8000-000000000012'
      and status = 'confirmed' and not has_conflict and waitlist_reason is null
      and not ground_session_logged
  ) then
    raise exception 'The migration did not clear the stale waitlist flag';
  end if;
end;
$$;

do $$
declare
  instructor uuid := '20000000-0000-4000-8000-000000000002';
  blocker uuid;
  session_id uuid;
  start_at timestamptz;
  end_at timestamptz;
  scenario text;
  candidate_kind text;
  already_logged boolean;
  expected_clear boolean;
begin
  foreach scenario in array array['time edit', 'cancellation', 'still overlaps', 'past flight', 'logged ground', 'future flight'] loop
    start_at := case when scenario = 'future flight' then now() + interval '1 hour' else now() - interval '2 hours' end;
    end_at := start_at + interval '1 hour';
    candidate_kind := case when scenario in ('past flight', 'future flight') then 'flight' else 'ground' end;
    already_logged := scenario = 'logged ground';
    expected_clear := scenario in ('time edit', 'cancellation', 'future flight');

    insert into public.bookings (instructor_id, booking_kind, start_time, end_time)
    values (instructor, 'flight', start_at - interval '2 hours', end_at)
    returning id into blocker;

    insert into public.bookings (instructor_id, booking_kind, start_time, end_time, ground_session_logged)
    values (instructor, candidate_kind, start_at, end_at, already_logged)
    returning id into session_id;

    if not exists (
      select 1 from public.bookings where id = session_id and has_conflict and waitlist_reason = 'resource_conflict'
    ) then
      raise exception 'Expected a real waitlist conflict before %', scenario;
    end if;

    if scenario = 'cancellation' then
      update public.bookings set status = 'cancelled', deleted_at = now() where id = blocker;
    else
      update public.bookings
      set end_time = start_at + case when scenario = 'still overlaps' then interval '15 minutes' else interval '0' end
      where id = blocker;
    end if;

    if not exists (
      select 1 from public.bookings b
      where b.id = session_id and b.status = 'confirmed'
        and b.start_time = start_at and b.end_time = end_at
        and b.ground_session_logged = already_logged
        and b.has_conflict = (not expected_clear)
        and b.waitlist_reason is not distinct from case when expected_clear then null else 'resource_conflict' end
    ) then
      raise exception 'Unexpected waitlist or booking state after %', scenario;
    end if;

    delete from public.bookings where id in (blocker, session_id);
  end loop;
end;
$$;

select 'PASS: ended ground sessions clear after edits and cancellations when the full slot is free' as result;
