create schema cron;
create function cron.schedule(text,text,text) returns integer language sql as $$ select 1 $$;
create schema auth;
create function auth.uid() returns uuid language sql as $$ select null::uuid $$;
create function private.instructor_roster_available_for_slot(uuid,timestamptz,timestamptz,boolean)
returns boolean language sql as $$ select true $$;
create function public.trial_voucher_instructor_available_for_slot(uuid,timestamptz,timestamptz)
returns boolean language sql as $$ select true $$;
create table public.aircraft(id uuid, status text, required_endorsement_type text);
create table public.endorsements(student_id uuid, is_active boolean, type text, expiry_date date);
create table public.trial_flight_voucher_products(id uuid, aircraft_ids uuid[], instructor_ids uuid[], duration_minutes int, booking_instructions text);
alter table public.bookings alter id set default gen_random_uuid(),
 add student_id uuid, add aircraft_id uuid, add instructor_id uuid, add start_time timestamptz,
 add end_time timestamptz, add payment_type text, add status text, add has_conflict boolean, add notes text,
 add deleted_at timestamptz, add is_guest_booking boolean, add flight_logged boolean;
alter table public.trial_flight_vouchers add created_at timestamptz default now(), add updated_at timestamptz,
 add expires_at timestamptz, add send_to_recipient boolean, add recipient_delivery_at timestamptz, add product_id uuid,
 add redeemed_by_user_id uuid, add payment_amount numeric, alter is_test_mode set default false;
insert into trial_flight_vouchers (status, payment_status, paid_at) values ('issued', 'paid','2026-12-29 06:35Z');
alter table trial_flight_vouchers add notes text, add checkout_intent text default 'gift_certificate',
  add delivered_at timestamptz, add email_delivery_claimed_at timestamptz;
create schema vault;
create table vault.decrypted_secrets(name text, decrypted_secret text);
insert into vault.decrypted_secrets values ('notification_push_worker_secret','test-only');
create schema net;
create function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds int)
returns bigint language sql as $$
  select case when url like '%/send-trial-voucher-email' and headers->>'X-Push-Worker-Secret'='test-only'
    and body->>'action'='send-due' then 1::bigint end
$$;
