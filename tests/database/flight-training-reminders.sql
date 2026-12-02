\set ON_ERROR_STOP on
begin;

create schema private;
grant usage on schema private to service_role;
create table public.flight_logs (
  id uuid primary key, scenario text, booking_id uuid, student_id uuid, instructor_id uuid,
  aircraft_id uuid, start_time timestamptz, training_record_overdue_email_sent_at timestamptz,
  training_record_status text not null default 'pending'
);
create table public.training_records (
  flight_log_id uuid, booking_id uuid, student_id uuid, status text,
  ground_session_log_id uuid, flight_review_record_id uuid
);
create table public.flight_review_records (
  flight_log_id uuid, booking_id uuid, candidate_id uuid, status text
);
grant select on public.flight_logs, public.training_records, public.flight_review_records to service_role;

insert into public.flight_logs (id, scenario, booking_id, student_id, instructor_id, training_record_status)
select md5(scenario)::uuid, scenario, md5(scenario || ' booking')::uuid, md5('student')::uuid,
       case when scenario <> 'self hire' then md5('instructor')::uuid end,
       case when scenario = 'dismissed' then 'dismissed' else 'pending' end
from unnest(array['lesson', 'booking-only', 'review', 'further training', 'draft', 'cancelled',
                  'ground', 'different flight', 'different student', 'missing', 'dismissed', 'self hire']) scenario;

insert into public.training_records
select case when scenario = 'booking-only' then null
            when scenario = 'different flight' then md5('unrelated flight log')::uuid else id end,
       booking_id, case when scenario = 'different student' then md5('other student')::uuid else student_id end,
       case when scenario = 'draft' then 'draft' when scenario = 'booking-only' then 'submitted' else 'locked' end,
       case when scenario = 'ground' then md5('ground session')::uuid end,
       case when scenario = 'cancelled' then md5('cancelled review')::uuid end
from public.flight_logs
where scenario in ('lesson', 'booking-only', 'draft', 'cancelled', 'ground', 'different flight', 'different student');

insert into public.flight_review_records
select id, booking_id, student_id, case scenario
  when 'review' then 'completed' when 'cancelled' then 'cancelled' else 'further_training_required' end
from public.flight_logs where scenario in ('review', 'further training', 'cancelled');

\ir ../../supabase/migrations/20261202150000_reconcile_submitted_flight_training_records.sql

do $$
begin
  if (select array_agg(scenario order by scenario) from public.flight_logs where training_record_status = 'recorded')
     is distinct from array['booking-only', 'further training', 'lesson', 'review'] then
    raise exception 'Backfill must reconcile only submitted records from the matching flight';
  end if;
  if has_table_privilege('authenticated', 'public.pending_flight_training_reminders', 'select')
     or has_table_privilege('anon', 'public.pending_flight_training_reminders', 'select') then
    raise exception 'The reminder queue must be service-only';
  end if;
end;
$$;

-- A stale flight-log client can resend a pending status when editing the log.
update public.flight_logs set training_record_status = 'pending' where scenario = 'lesson';
do $$
begin
  if (select training_record_status from public.flight_logs where scenario = 'lesson') <> 'recorded' then
    raise exception 'Editing the flight log reopened a submitted record';
  end if;
end;
$$;

-- Simulate a submission whose legacy client has yet to update the queue flag.
insert into public.training_records (flight_log_id, booking_id, student_id, status)
select id, booking_id, student_id, 'submitted' from public.flight_logs where scenario = 'missing';

set local role service_role;
do $$
begin
  if (select array_agg(log.scenario order by log.scenario)
      from public.pending_flight_training_reminders reminder join public.flight_logs log using (id))
     is distinct from array['cancelled', 'different flight', 'different student', 'draft', 'ground'] then
    raise exception 'The reminder must skip submitted evidence and keep genuine outstanding flights';
  end if;
end;
$$;
reset role;

delete from public.training_records where flight_log_id = md5('lesson')::uuid;
update public.flight_logs set training_record_status = 'pending' where scenario = 'lesson';
do $$
begin
  if not exists (select 1 from public.pending_flight_training_reminders where id = md5('lesson')::uuid) then
    raise exception 'Flight must be allowed to reopen after its record is removed';
  end if;
end;
$$;

rollback;
