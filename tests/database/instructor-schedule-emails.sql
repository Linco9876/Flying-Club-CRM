\set ON_ERROR_STOP on
begin;
create schema private;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
create table private.function_permission_manifest(
  signature text, function_name text, classification text, allowed_roles text[],
  security_definer boolean, fixed_search_path boolean, rationale text, reviewed_at date
);
create function private.assert_function_permission_manifest() returns void language sql as $$ select $$;
create table public.users(id uuid primary key, email text, name text, is_active boolean, role text, is_senior_instructor boolean);
create table public.user_roles(user_id uuid, role text);
create table public.user_preferences(user_id uuid primary key);
create table public.aircraft(id uuid primary key, registration text, make text, model text);
create table public.bookings(
  id uuid primary key default gen_random_uuid(), student_id uuid, instructor_id uuid, aircraft_id uuid,
  start_time timestamptz, end_time timestamptz, location text, booking_kind text default 'flight',
  private_aircraft_registration text, private_aircraft_type text, is_guest_booking boolean default false,
  guest_email text, guest_name text, trial_flight_voucher_id uuid, status text default 'confirmed',
  deleted_at timestamptz, has_conflict boolean default false
);
create table public.notification_settings(
  email_notifications_enabled boolean, booking_confirmation_enabled boolean, booking_reminder_24h_enabled boolean
);
-- Force the reminder to be due so the test can run at any time of day.
create function private.guest_booking_reminder_scheduled_for(p_start_time timestamptz) returns timestamptz
language sql stable as $$ select now()-interval '1 hour' $$;
\ir ../../supabase/migrations/20261110090000_personal_booking_email_opt_in.sql
\ir ../../supabase/migrations/20261214220353_instructor_schedule_digest.sql

do $$
declare
  trainer uuid := gen_random_uuid();
  learner uuid := gen_random_uuid();
  opted_out uuid := gen_random_uuid();
  aircraft_id uuid := gen_random_uuid();
  local_tomorrow date := (now() at time zone 'Australia/Sydney')::date+1;
  t timestamptz := local_tomorrow::timestamp at time zone 'Australia/Sydney';
  flight uuid;
  ground uuid;
  old_reminder uuid;
  schedule uuid;
  bookings jsonb;
begin
  insert into public.notification_settings values(true,true,true);
  insert into public.aircraft values(aircraft_id,'VH-BIU','Piper','Archer');
  insert into public.users values
    (trainer,'trainer@example.invalid','Trainer',true,'pilot',false),
    (learner,'learner@example.invalid','Pilot <Test>',true,'pilot',false),
    (opted_out,'opted-out@example.invalid','Opted out',true,'instructor',false);
  insert into public.user_roles values(trainer,'instructor');
  insert into public.user_preferences values(trainer,true),(learner,true),(opted_out,false);

  insert into public.bookings(student_id,instructor_id,aircraft_id,start_time,end_time,location)
    values(learner,trainer,aircraft_id,t+interval '10 hours',t+interval '11 hours','Bendigo') returning id into flight;
  insert into public.bookings(student_id,instructor_id,start_time,end_time,booking_kind)
    values(learner,trainer,t+interval '8 hours',t+interval '9 hours','ground') returning id into ground;
  insert into public.bookings(student_id,aircraft_id,start_time,end_time)
    values(trainer,aircraft_id,t+interval '12 hours',t+interval '13 hours');
  insert into public.bookings(student_id,instructor_id,aircraft_id,start_time,end_time,status)
    values(learner,trainer,aircraft_id,t+interval '14 hours',t+interval '15 hours','cancelled'),
      (learner,opted_out,aircraft_id,t+interval '16 hours',t+interval '17 hours','confirmed'),
      (learner,trainer,aircraft_id,t+interval '34 hours',t+interval '35 hours','confirmed');

  -- A reminder already in the queue must not slip through the new policy.
  insert into public.participant_booking_emails(booking_id,recipient_id,kind,start_time)
    values(flight,trainer,'day_prior_reminder',t+interval '10 hours') returning id into old_reminder;
  perform * from public.claim_participant_booking_emails();
  assert not exists(select 1 from public.participant_booking_email_details(old_reminder,1)),
    'Legacy per-booking instructor reminder is suppressed at delivery';
  assert (select count(*)=1 from public.participant_booking_emails
    where kind='day_prior_reminder' and recipient_id=trainer), 'No new one-booking reminders for the instructor';
  assert (select count(*)=3 from public.participant_booking_emails
    where kind='day_prior_reminder' and recipient_id=learner), 'Pilot reminders still cover tomorrow’s bookings';
  assert exists(select 1 from public.participant_booking_emails
    where kind='confirmation' and recipient_id=trainer), 'Booking confirmations still queue';

  select delivery_id into strict schedule from public.claim_instructor_schedule_emails();
  select d.bookings into strict bookings from public.instructor_schedule_email_details(schedule,1) d;
  assert jsonb_array_length(bookings)=3,'Ground, dual and instructor’s own solo flight appear once each';
  assert bookings->0->>'aircraftLabel'='Ground session','Schedule is chronological';
  assert bookings->1->>'pilotName'='Pilot <Test>' and bookings->1->>'aircraftLabel'='VH-BIU Piper Archer';
  assert not exists(select 1 from public.claim_instructor_schedule_emails()),'Repeated claims cannot deliver twice';
  assert not exists(select 1 from public.instructor_schedule_email_details(schedule,2)),'A stale attempt cannot read the schedule';
  update public.user_preferences set booking_email_opt_in=false where user_id=trainer;
  assert not exists(select 1 from public.instructor_schedule_email_details(schedule,1)),'Opt-out is rechecked immediately before delivery';
  update public.user_preferences set booking_email_opt_in=true where user_id=trainer;
  delete from public.bookings where id=ground;
  select d.bookings into strict bookings from public.instructor_schedule_email_details(schedule,1) d;
  assert jsonb_array_length(bookings)=2,'Deleting a booking updates the digest and preserves its delivery record';
  update public.participant_booking_emails set status='sent' where id=schedule;
  assert not exists(select 1 from public.claim_instructor_schedule_emails()),'A sent digest does not resend when the calendar changes';
  update public.user_preferences set booking_email_opt_in=true where user_id=opted_out;
  insert into public.participant_booking_emails(booking_id,recipient_id,kind,start_time,status)
    values(flight,opted_out,'day_prior_reminder',t+interval '16 hours','sent');
  assert not exists(select 1 from public.claim_instructor_schedule_emails()),
    'Cutover does not send a second email to an instructor who already received a reminder';
  assert not has_function_privilege('authenticated','public.instructor_schedule_email_details(uuid,integer)','execute');
end $$;
rollback;
