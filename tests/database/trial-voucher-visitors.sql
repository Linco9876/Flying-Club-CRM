create function auth.role() returns text language sql as $$ select 'service_role' $$;
alter table bookings add created_at timestamptz default now(), add booking_purpose text, add casual_contact_id uuid, add guest_name text, add guest_email text, add guest_phone text;
alter table trial_flight_vouchers add redeemed_at timestamptz;
alter table trial_flight_voucher_products add is_active boolean default true;
alter table flight_logs add student_id uuid;
create table users(id uuid primary key default gen_random_uuid(),name text,email text,phone text,
  is_active boolean default true,portal_access_scope text,updated_at timestamptz,
  xero_contact_id uuid,xero_contact_name text,xero_contact_email text,xero_contact_linked_at timestamptz);
create table casual_contacts(id uuid primary key default gen_random_uuid(),name text,email text,phone text,
  promoted_to_user_id uuid,promoted_at timestamptz,created_by uuid,created_at timestamptz default now(),
  updated_at timestamptz,last_booking_at timestamptz,status text default 'active',
  xero_contact_id uuid,xero_contact_name text,xero_contact_email text,xero_contact_linked_at timestamptz);
create table casual_contact_events(casual_contact_id uuid,event_type text,booking_id uuid,actor_id uuid,target_user_id uuid,details jsonb);
create table scholarship_registrations(id uuid,ground_booking_id uuid,flight_booking_id uuid);
create table training_records(id uuid,booking_id uuid,student_id uuid);
create table student_matrix_assessments(training_record_id uuid,student_id uuid);
create table training_deficiencies(student_id uuid,source_training_record_id uuid,resolution_training_record_id uuid);
create table flight_review_records(id uuid,booking_id uuid,flight_log_id uuid,source_training_record_id uuid,candidate_id uuid);
create table flight_review_attachments(review_record_id uuid,candidate_id uuid);
create table account_transactions(user_id uuid,type text,flight_log_id uuid);
create table notifications(user_id uuid,booking_id uuid);
insert into users (portal_access_scope,name,email,phone) values
 ('trial_voucher','Legacy Guest','legacy@example.test','0411111111'),
 ('guest_placeholder','Guest','guest-booking-placeholder@membersflight.local',null), ('full','Member','member@example.test',null);
update users set is_active=false where portal_access_scope='guest_placeholder';
insert into trial_flight_vouchers(status,payment_status,redeemed_by_user_id)
  select 'redeemed','paid',id from users where portal_access_scope='trial_voucher';
