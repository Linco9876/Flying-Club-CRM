begin;
-- Run in a transaction with the migration installed; all fixtures and the no-op worker roll back.
create or replace function public.invoke_guest_booking_email_worker(p_delivery_id uuid default null)
returns bigint language sql security definer set search_path=public,pg_temp as $$select null::bigint$$;
create temp table guest_email_fixture as select * from public.bookings where false;
create trigger consent before insert or update on guest_email_fixture
for each row execute function private.set_guest_review_consent_timestamp();
create trigger queue_guest_booking_emails_trigger after insert or update on guest_email_fixture
for each row execute function private.queue_guest_booking_emails();
create trigger queue_guest_booking_time_update_email_trigger after update of start_time,end_time on guest_email_fixture
for each row when (old.start_time is distinct from new.start_time or old.end_time is distinct from new.end_time)
execute function private.queue_guest_booking_time_update_email();
do $test$
declare b public.bookings%rowtype; d public.guest_booking_email_deliveries%rowtype;
  initial_start timestamptz := date_trunc('day',clock_timestamp())+interval '10 days 12 hours';
  initial_end timestamptz := initial_start+interval '1 hour'; n integer; original_end timestamptz;
begin
  select * into strict b from public.bookings order by id limit 1;
  b.is_guest_booking:=true; b.guest_email:='codex-guest-audit@example.invalid'; b.guest_name:='Rollback test';
  b.guest_review_consent:=true; b.guest_review_consent_at:=null; b.trial_flight_voucher_id:=null;
  b.deleted_at:=null; b.status:='confirmed'; b.start_time:=initial_start; b.end_time:=initial_end;
  insert into guest_email_fixture select b.*;
  if not (select guest_review_consent and guest_review_consent_at is not null from guest_email_fixture) then raise exception 'Consent not retained'; end if;
  select * into strict d from public.guest_booking_email_deliveries where booking_id=b.id and recipient_email=b.guest_email and delivery_kind='confirmation';
  if d.booking_end_time is distinct from initial_end then raise exception 'Initial end snapshot missing'; end if;
  update public.guest_booking_email_deliveries set status='sent',sent_at=clock_timestamp(),provider_message_id='rollback-only' where id=d.id;
  for n in 1..10 loop
    update guest_email_fixture set start_time=initial_start+make_interval(mins=>n*5),end_time=initial_end+make_interval(mins=>n*5);
  end loop;
  select count(*) into n from public.guest_booking_email_deliveries where booking_id=b.id and delivery_kind='confirmation' and status='pending' and recipient_email=b.guest_email;
  if n<>1 then raise exception 'Rapid changes queued % messages instead of one',n; end if;
  select * into strict d from public.guest_booking_email_deliveries where booking_id=b.id and delivery_kind='confirmation' and status='pending' and recipient_email=b.guest_email;
  if d.booking_start_time<>initial_start+interval '50 minutes' or d.previous_booking_start_time<>initial_start or d.previous_booking_end_time<>initial_end then raise exception 'Wrong before/after snapshot'; end if;
  if d.scheduled_for<clock_timestamp()+interval '4 minutes 50 seconds' or d.next_attempt_at<>d.scheduled_for then raise exception 'Quiet period missing'; end if;
  update guest_email_fixture set start_time=initial_start,end_time=initial_end;
  if exists(select 1 from public.guest_booking_email_deliveries where booking_id=b.id and delivery_kind='confirmation' and status='pending' and recipient_email=b.guest_email) then raise exception 'Return to emailed time queued unnecessary email'; end if;
  -- End-only changes, legacy confirmations without end snapshots, and reverting.
  update public.guest_booking_email_deliveries set booking_end_time=null where booking_id=b.id and delivery_kind='confirmation' and status='sent' and recipient_email=b.guest_email;
  update guest_email_fixture set end_time=initial_end+interval '10 minutes';
  update guest_email_fixture set end_time=initial_end+interval '20 minutes';
  select * into strict d from public.guest_booking_email_deliveries where booking_id=b.id and delivery_kind='confirmation' and status='pending' and recipient_email=b.guest_email;
  if d.previous_booking_end_time<>initial_end then raise exception 'Legacy original end time lost'; end if;
  update guest_email_fixture set end_time=initial_end;
  if exists(select 1 from public.guest_booking_email_deliveries where booking_id=b.id and delivery_kind='confirmation' and status='pending' and recipient_email=b.guest_email) then raise exception 'Legacy revert sends email'; end if;
  update guest_email_fixture set start_time=initial_start+interval '1 hour',end_time=initial_end+interval '1 hour';
  update guest_email_fixture set status='cancelled';
  if exists(select 1 from public.guest_booking_email_deliveries where booking_id=b.id and delivery_kind in ('confirmation','day_prior_reminder') and status='pending' and recipient_email=b.guest_email) then raise exception 'Cancellation left pending operational emails'; end if;
  update guest_email_fixture set guest_review_consent=false;
  if (select guest_review_consent_at is not null from guest_email_fixture) then raise exception 'Consent withdrawal timestamp retained'; end if;
  update guest_email_fixture set guest_email=null,guest_review_consent=true;
  if (select guest_review_consent from guest_email_fixture) then raise exception 'Consent accepted without email'; end if;
end;
$test$;
-- Exercise real flight-log consent eligibility without creating/logging a real flight.
create temp table guest_review_log_fixture as select * from public.flight_logs where false;
create trigger queue_review after insert on guest_review_log_fixture
for each row execute function private.queue_guest_review_request_after_flight_log();
do $test$
declare b public.bookings%rowtype; f public.flight_logs%rowtype; n integer;
begin
  select booking.* into strict b from public.bookings booking join public.flight_logs fl on fl.booking_id=booking.id
    where booking.is_guest_booking and booking.deleted_at is null and booking.status not in ('cancelled','no-show')
      and booking.end_time>clock_timestamp()-interval '6 days' and booking.end_time<clock_timestamp()
    order by booking.end_time desc limit 1;
  select * into strict f from public.flight_logs where booking_id=b.id limit 1;
  update public.bookings set guest_email='codex-review-audit@example.invalid',guest_review_consent=true where id=b.id;
  if not exists(select 1 from public.guest_booking_email_deliveries where booking_id=b.id and delivery_kind='guest_review_request' and recipient_email='codex-review-audit@example.invalid' and status='pending') then raise exception 'Late explicit consent did not queue feedback'; end if;
  insert into guest_review_log_fixture select f.*;
  insert into guest_review_log_fixture select f.*;
  select count(*) into n from public.guest_booking_email_deliveries where booking_id=b.id and delivery_kind='guest_review_request' and recipient_email='codex-review-audit@example.invalid';
  if n<>1 then raise exception 'Review request not queued exactly once: %',n; end if;
  update public.bookings set guest_name=guest_name where id=b.id;
  if not exists(select 1 from public.guest_booking_email_deliveries where booking_id=b.id and delivery_kind='guest_review_request' and recipient_email='codex-review-audit@example.invalid' and status='pending') then raise exception 'Ordinary booking edit cancelled feedback'; end if;
  update public.bookings set guest_review_consent=false where id=b.id;
  if exists(select 1 from public.guest_booking_email_deliveries where booking_id=b.id and delivery_kind='guest_review_request' and recipient_email='codex-review-audit@example.invalid' and status='pending') then raise exception 'Withdrawal did not cancel feedback'; end if;
  update public.bookings set guest_review_consent=true where id=b.id;
  select count(*) into n from public.guest_booking_email_deliveries where booking_id=b.id and delivery_kind='guest_review_request' and recipient_email='codex-review-audit@example.invalid' and status='pending';
  if n<>1 then raise exception 'Explicit re-consent did not queue one new attempt'; end if;
  update public.guest_booking_email_deliveries set status='sent',sent_at=clock_timestamp(),provider_message_id='rollback-only'
    where booking_id=b.id and delivery_kind='guest_review_request' and recipient_email='codex-review-audit@example.invalid' and status='pending';
  update public.bookings set guest_review_consent=false where id=b.id;
  update public.bookings set guest_review_consent=true where id=b.id;
  if exists(select 1 from public.guest_booking_email_deliveries where booking_id=b.id and delivery_kind='guest_review_request' and recipient_email='codex-review-audit@example.invalid' and status='pending') then raise exception 'Re-consent duplicated a sent review'; end if;
  insert into public.guest_review_email_suppressions(email,reason) values ('codex-unsubscribed@example.invalid','rollback test') on conflict(email) do nothing;
  update public.bookings set guest_email='codex-unsubscribed@example.invalid',guest_review_consent=true where id=b.id;
  if exists(select 1 from public.guest_booking_email_deliveries where booking_id=b.id and delivery_kind='guest_review_request' and recipient_email='codex-unsubscribed@example.invalid') then raise exception 'Unsubscribe ignored'; end if;
end;
$test$;

rollback;
