\set ON_ERROR_STOP on
begin;

create schema private;
create schema auth;
create function auth.uid() returns uuid language sql as $$select null::uuid$$;
create function auth.jwt() returns jsonb language sql as $$select '{}'::jsonb$$;
create table users (id uuid, is_active boolean, role text);
create table user_roles (user_id uuid, role text);
create table admin_audit_log (
  actor_id uuid, action text, area text, table_name text, record_id text,
  record_label text, old_data jsonb, new_data jsonb, changed_fields text[], metadata jsonb
);
create table aircraft (
  id uuid primary key default gen_random_uuid(), registration text, is_archived boolean default false
);
create table flight_types (
  id uuid primary key default gen_random_uuid(), name text, active boolean default true
);
create table aircraft_rates (
  id uuid primary key default gen_random_uuid(), aircraft_id uuid, flight_type_id uuid,
  charge_type text, solo_rate numeric, dual_rate numeric, flat_surcharge numeric default 0,
  weekend_surcharge numeric default 0, updated_at timestamptz default now()
);
create table trial_flight_voucher_products (id uuid primary key);
create table bookings (id uuid primary key, trial_flight_voucher_id uuid);
create table flight_logs (
  aircraft_id uuid, flight_type_id uuid, booking_id uuid,
  flight_duration numeric, start_time timestamptz, financial_capture_suppressed boolean default false
);
create table financial_operation_controls (id boolean);
create table xero_sync_queue (entity_id uuid, payload jsonb, status text);

insert into aircraft (registration) values ('VH-VLG');
insert into flight_types (name) values ('PAYG'), ('20 min Gift voucher');
insert into aircraft_rates (aircraft_id, flight_type_id, charge_type, solo_rate, dual_rate)
select a.id, f.id, 'tach', 410, 550 from aircraft a cross join flight_types f where f.name = 'PAYG';

\ir ../../supabase/migrations/20261127090000_aircraft_temporary_levies.sql
\ir ../../supabase/migrations/20261207082517_fix_aircraft_levy_voucher_exemptions.sql

do $$
declare
  aircraft_key uuid := (select id from aircraft);
  payg uuid := (select id from flight_types where name = 'PAYG');
  trial uuid := (select id from flight_types where name = '20 min Gift voucher');
  voucher_booking uuid := gen_random_uuid();
  levy numeric;
begin
  insert into aircraft_levies (aircraft_id, name, reason, basis, amount, starts_on, ends_on, flight_type_ids)
  values (aircraft_key, 'Fuel levy', 'Fuel cost', 'hour', 15, '2026-12-07', '2026-12-08', array[payg]);

  insert into flight_logs (aircraft_id, flight_type_id, start_time, flight_duration, aircraft_levy_amount)
  values (aircraft_key, payg, '2026-12-06 13:00:00+00', 1.5, 22.5)
  returning aircraft_levy_amount into levy;
  if levy is distinct from 22.5 then
    raise exception 'Expected one prorated levy from the Bendigo start date';
  end if;

  insert into flight_logs (aircraft_id, flight_type_id, start_time, flight_duration)
  values (aircraft_key, payg, '2026-12-06 12:59:59+00', 1.5)
  returning aircraft_levy_amount into levy;
  if levy is distinct from 0 then
    raise exception 'A flight before the Bendigo start date received the new levy';
  end if;

  insert into bookings values (voucher_booking, gen_random_uuid());
  insert into flight_logs (aircraft_id, flight_type_id, start_time, flight_duration, booking_id)
  values (aircraft_key, payg, '2026-12-07 00:00:00+00', 1.5, voucher_booking)
  returning aircraft_levy_amount into levy;
  if levy is distinct from 0 then
    raise exception 'Expected voucher bookings to be exempt even with a PAYG type';
  end if;

  begin
    update aircraft_levies set flight_type_ids = array[trial] where aircraft_id = aircraft_key;
    raise exception 'Attached a fuel levy to a trial flight';
  exception when others then
    if sqlerrm <> 'Trial flights and vouchers are excluded from aircraft levies.' then
      raise;
    end if;
  end;
end;
$$;

rollback;
