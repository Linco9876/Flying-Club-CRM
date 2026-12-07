\set ON_ERROR_STOP on
begin;

create schema private;
create schema auth;
create function auth.uid() returns uuid language sql as $$select null::uuid$$;
create function auth.jwt() returns jsonb language sql as $$select '{}'::jsonb$$;
create table users (id uuid, is_active boolean, role text);
create table user_roles (user_id uuid, role text);
create table admin_audit_log (
  id uuid primary key default gen_random_uuid(), occurred_at timestamptz not null default now(),
  actor_id uuid, action text not null, area text not null, table_name text not null, record_id text not null,
  record_label text, old_data jsonb, new_data jsonb, changed_fields text[] not null default '{}',
  metadata jsonb not null default '{}',
  constraint admin_audit_log_action_check check (action in ('UPDATE', 'DELETE'))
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

create temporary table hire_rates_before_release as
select * from (values
  ('24-4851', 205, 385, 205, 370, 10),
  ('24-4852', 275, 385, 260, 370, 10),
  ('24-5167', 275, 385, 260, 370, 10),
  ('24-5420', 275, 385, 260, 370, 10),
  ('VH-BIU', 345, 500, 325, 485, 15),
  ('VH-JHS', 345, 500, 325, 485, 15),
  ('VH-VLG', 425, 565, 395, 535, 15)
) as rates(registration, payg_solo, payg_dual, prepaid_solo, prepaid_dual, levy);

insert into aircraft (registration) select registration from hire_rates_before_release;
insert into flight_types (name) values ('PAYG'), ('Pre-Paid'), ('20 min Gift voucher');
insert into aircraft_rates (aircraft_id, flight_type_id, charge_type, solo_rate, dual_rate)
select a.id, f.id, 'tach', r.solo, r.dual
from hire_rates_before_release p
join aircraft a using (registration)
cross join lateral (values ('PAYG', p.payg_solo, p.payg_dual), ('Pre-Paid', p.prepaid_solo, p.prepaid_dual)) r(name, solo, dual)
join flight_types f on f.name = r.name;

\ir ../../supabase/migrations/20261127090000_aircraft_temporary_levies.sql
\ir ../../supabase/migrations/20261207082517_fix_aircraft_levy_voucher_exemptions.sql

do $$
declare
  aircraft_key uuid := (select id from aircraft where registration = 'VH-VLG');
  payg uuid := (select id from flight_types where name = 'PAYG');
  trial uuid := (select id from flight_types where name = '20 min Gift voucher');
  voucher_booking uuid := gen_random_uuid();
  levy numeric;
begin
  if (select count(*) from aircraft_levies where name = 'Fuel levy' and enabled and basis = 'hour') <> 7 then
    raise exception 'Expected one hourly fuel levy for every fleet aircraft';
  end if;
  if (select count(*)
      from hire_rates_before_release p
      join aircraft a using (registration)
      join aircraft_rates r on r.aircraft_id = a.id
      join flight_types f on f.id = r.flight_type_id
      join aircraft_levies l on l.aircraft_id = a.id and f.id = any(l.flight_type_ids)
      where l.amount = p.levy
        and r.solo_rate + l.amount = case f.name when 'PAYG' then p.payg_solo when 'Pre-Paid' then p.prepaid_solo end
        and r.dual_rate + l.amount = case f.name when 'PAYG' then p.payg_dual when 'Pre-Paid' then p.prepaid_dual end) <> 14 then
    raise exception 'Expected all 14 solo and dual rate pairs to retain their totals';
  end if;
  if (select count(*) from admin_audit_log where action = 'INSERT' and table_name = 'aircraft_levies') <> 7 then
    raise exception 'Expected the release to audit all seven levy creations';
  end if;

  begin
    insert into admin_audit_log (action, area, table_name, record_id) values ('INSERT', 'Aircraft', 'aircraft', aircraft_key::text);
    raise exception 'Allowed an unrelated INSERT audit action';
  exception when check_violation then null;
  end;

  update aircraft_levies set ends_on = '2026-12-08' where aircraft_id = aircraft_key;
  if not exists (select 1 from admin_audit_log where action = 'UPDATE' and table_name = 'aircraft_levies'
                 and old_data->>'ends_on' = '9999-12-31' and new_data->>'ends_on' = '2026-12-08') then
    raise exception 'Expected the levy end date change to be audited';
  end if;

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
