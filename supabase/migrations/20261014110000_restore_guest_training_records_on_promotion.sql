-- Guest logs are deferred until their booking is linked to a portal profile.
create or replace function private.defer_guest_flight_training_record()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
declare guest_booking boolean;
begin
  -- Serialize a new log with promotion so neither can miss the other.
  select is_guest_booking into guest_booking
  from public.bookings where id = new.booking_id for share;
  if guest_booking and new.training_record_status <> 'recorded' then
    new.training_record_status := 'dismissed';
  end if;
  return new;
end;
$$;
revoke all on function private.defer_guest_flight_training_record() from public, anon, authenticated;

create trigger defer_guest_flight_training_record
before insert on public.flight_logs
for each row execute function private.defer_guest_flight_training_record();

create or replace function private.restore_promoted_guest_flight_records()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  -- The promotion RPC subsequently transfers other history in the same transaction.
  -- Handle the queue here so every supported booking-link path behaves consistently.
  update public.flight_logs log
  set student_id = new.student_id,
      training_record_status = 'pending',
      training_record_overdue_email_sent_at = null,
      updated_at = now()
  where log.booking_id = new.id
    and log.training_record_status = 'dismissed'
    and not exists (
      select 1 from public.training_records record
      where record.flight_log_id = log.id
         or (record.booking_id = log.booking_id and record.ground_session_log_id is null)
    )
    and not exists (
      select 1 from public.flight_review_records review
      where (review.flight_log_id = log.id or review.booking_id = log.booking_id)
        and review.status <> 'cancelled'
    );
  return new;
end;
$$;
revoke all on function private.restore_promoted_guest_flight_records() from public, anon, authenticated;

create trigger restore_promoted_guest_flight_records
after update of is_guest_booking, student_id on public.bookings
for each row
when (old.is_guest_booking is true and new.is_guest_booking is false and new.student_id is not null)
execute function private.restore_promoted_guest_flight_records();

-- Bring older unrecorded guest flights into the same queue state.
update public.flight_logs log
set training_record_status = 'dismissed', updated_at = now()
from public.bookings booking
where log.booking_id = booking.id and booking.is_guest_booking
  and log.training_record_status = 'pending'
  and not exists (
    select 1 from public.training_records record
    where record.flight_log_id = log.id
       or (record.booking_id = log.booking_id and record.ground_session_log_id is null)
  )
  and not exists (
    select 1 from public.flight_review_records review
    where (review.flight_log_id = log.id or review.booking_id = log.booking_id)
      and review.status <> 'cancelled'
  );

