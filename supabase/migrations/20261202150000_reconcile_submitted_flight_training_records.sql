create function private.flight_log_has_submitted_training_record(
  p_flight_log_id uuid,
  p_booking_id uuid,
  p_student_id uuid
)
returns boolean language sql stable set search_path = pg_catalog, pg_temp as $$
  select exists (
    select 1 from public.training_records lesson
    where lesson.student_id = p_student_id
      and lesson.status in ('submitted', 'acknowledged', 'locked')
      and lesson.ground_session_log_id is null
      and lesson.flight_review_record_id is null
      and (lesson.flight_log_id = p_flight_log_id
        or (lesson.flight_log_id is null and lesson.booking_id = p_booking_id))
  ) or exists (
    select 1 from public.flight_review_records review
    where review.candidate_id = p_student_id
      and review.status in ('completed', 'further_training_required')
      and (review.flight_log_id = p_flight_log_id
        or (review.flight_log_id is null and review.booking_id = p_booking_id))
  );
$$;
revoke all on function private.flight_log_has_submitted_training_record(uuid, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function private.flight_log_has_submitted_training_record(uuid, uuid, uuid) to service_role;

-- Legacy clients can still send a queue status when saving a flight-log edit.
create function private.protect_submitted_flight_training_status()
returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if new.training_record_status in ('pending', 'dismissed')
     and private.flight_log_has_submitted_training_record(new.id, new.booking_id, new.student_id) then
    new.training_record_status := 'recorded';
  end if;
  return new;
end;
$$;
revoke all on function private.protect_submitted_flight_training_status() from public, anon, authenticated, service_role;

-- Run after existing BEFORE triggers that derive the initial guest queue status.
create trigger protect_submitted_flight_training_status
before insert or update of training_record_status, booking_id, student_id on public.flight_logs
for each row execute function private.protect_submitted_flight_training_status();

create view public.pending_flight_training_reminders with (security_invoker = true) as
select log.id, log.student_id, log.instructor_id, log.aircraft_id, log.start_time,
       log.training_record_overdue_email_sent_at
from public.flight_logs log
where log.training_record_status = 'pending'
  and log.instructor_id is not null
  and not private.flight_log_has_submitted_training_record(log.id, log.booking_id, log.student_id);

revoke all on public.pending_flight_training_reminders from public, anon, authenticated, service_role;
grant select on public.pending_flight_training_reminders to service_role;

update public.flight_logs log
set training_record_status = 'recorded'
where log.training_record_status in ('pending', 'dismissed')
  and private.flight_log_has_submitted_training_record(log.id, log.booking_id, log.student_id);
