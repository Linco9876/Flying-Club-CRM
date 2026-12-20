\set ON_ERROR_STOP on
begin;

create schema auth;
create schema private;
create function auth.jwt() returns jsonb language sql stable
  as $$select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb)$$;
create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;
grant usage on schema auth to authenticated;

create table users (id uuid primary key, role text, is_active boolean, portal_access_scope text);
create function public.current_user_is_admin() returns boolean language sql stable security definer
  set search_path = public, pg_temp as $$select exists(select 1 from users where id = auth.uid() and role = 'admin' and is_active)$$;
create function public.current_user_has_staff_role() returns boolean language sql stable security definer
  set search_path = public, pg_temp as $$select exists(select 1 from users where id = auth.uid() and role in ('admin', 'instructor') and is_active)$$;
create table aircraft_rates (
  aircraft_id uuid, flight_type_id uuid, charge_type text, solo_rate numeric, dual_rate numeric,
  flat_surcharge numeric, weekend_surcharge numeric
);
create table flight_types (id uuid primary key, active boolean, name text);
create table trial_flight_voucher_products (flight_type_id uuid);
create table bookings (
  id uuid primary key, student_id uuid, is_guest_booking boolean default false, trial_flight_voucher_id uuid, flight_logged boolean, instructor_id uuid
);
create table flight_logs (
  id uuid primary key default gen_random_uuid(), created_by uuid, student_id uuid, instructor_id uuid,
  aircraft_id uuid, flight_type_id uuid, booking_id uuid, start_time timestamptz, end_time timestamptz,
  flight_duration numeric, dual_time numeric, solo_time numeric, passengers integer,
  aircraft_levy_amount numeric default 0, calculated_cost numeric, total_cost numeric,
  financial_capture_suppressed boolean not null default false, payment_type text, flight_billing_choice text,
  declared_topup jsonb, charge_split jsonb, payment_status text,
  xero_invoice_id text, xero_payment_id text, xero_sync_status text, stripe_checkout_session_id text,
  is_test_mode boolean, stripe_mode text, private_aircraft_registration text, private_aircraft_type text,
  external_instructor_name text, created_at timestamptz not null default now()
);
create table training_records (flight_log_id uuid, booking_id uuid);
create table account_transactions (flight_log_id uuid, amount numeric);
create table financial_operation_controls(id boolean, flight_invoicing_enabled boolean, flight_billing_enabled_at timestamptz);
insert into financial_operation_controls values (true, false, now() - interval '1 day');
create table xero_sync_queue(entity_id uuid, payload jsonb, status text);
create function private.assert_function_permission_manifest() returns void
  language plpgsql as $$ begin return; end $$;
create temporary table queue_activity (scope text, flight_id uuid);
create function public.queue_xero_flight_invoice_sync() returns trigger language plpgsql as $$
begin insert into pg_temp.queue_activity values ('legacy', new.id); return new; end; $$;
create function private.queue_scoped_flight_billing() returns trigger language plpgsql as $$
begin insert into pg_temp.queue_activity values ('scoped', new.id); return new; end; $$;
create trigger queue_xero_flight_invoice_sync_trigger before insert or update on flight_logs
  for each row execute function public.queue_xero_flight_invoice_sync();
create trigger queue_scoped_flight_billing after insert or update on flight_logs
  for each row execute function private.queue_scoped_flight_billing();

\ir ../../supabase/migrations/20261209062627_flight_second_payer.sql
\ir ../../supabase/migrations/20261118125000_flight_billing_pending_lock.sql
create trigger aa_prepare_scoped_flight_billing before insert or update on flight_logs
  for each row execute function private.prepare_scoped_flight_billing();
\ir ../../supabase/migrations/20261220045506_default_booked_instructor_dual_hire.sql

insert into users values
  ('00000000-0000-0000-0000-000000000001', 'instructor', true, 'full'),
  ('00000000-0000-0000-0000-000000000002', 'pilot', true, 'full'),
  ('00000000-0000-0000-0000-000000000003', 'pilot', true, 'full'),
  ('00000000-0000-0000-0000-000000000004', 'admin', true, 'full');
insert into flight_types values ('00000000-0000-0000-0000-000000000011', true, 'PAYG');
insert into aircraft_rates values ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000011', 'tach', 330.01, 485, 0, 0);
insert into bookings values
  ('00000000-0000-0000-0000-000000000015', '00000000-0000-0000-0000-000000000002', false, null, true);
insert into flight_logs (calculated_cost) values (20);

create function pg_temp.insert_shared_flight(second_amount bigint, quoted_total bigint,
    second_payer uuid default '00000000-0000-0000-0000-000000000003', logged_dual numeric default 0)
returns uuid language sql as $$
  insert into flight_logs (created_by, student_id, aircraft_id, flight_type_id, booking_id, start_time,
    flight_duration, dual_time, solo_time, aircraft_levy_amount, shared_charge_request)
  values (auth.uid(), '00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000010',
    '00000000-0000-0000-0000-000000000011', '00000000-0000-0000-0000-000000000015', '2026-12-09 00:00Z',
    1, logged_dual, 1 - logged_dual, 15, jsonb_build_object('payerId', second_payer, 'amountCents', second_amount, 'totalCents', quoted_total))
  returning id
$$;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001","aal":"aal1"}', true);
do $$
begin
  begin
    perform pg_temp.insert_shared_flight(17250, 34501);
    raise exception 'Allowed staff entry without MFA';
  exception when others then
    if sqlerrm not like 'A verified instructor%' then raise; end if;
  end;
end $$;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001","aal":"aal2"}', true);
do $$
declare
  flight_id uuid;
  unused_flight uuid;
begin
  begin
    perform pg_temp.insert_shared_flight(17250, 34500);
    raise exception 'Allowed a stale amount';
  exception when others then
    if sqlerrm not like 'The aircraft price has changed%' then raise; end if;
  end;
  begin
    perform pg_temp.insert_shared_flight(17250, 34501, '00000000-0000-0000-0000-000000000002');
    raise exception 'Allowed a duplicate payer';
  exception when others then
    if sqlerrm not like 'Choose two different%' then raise; end if;
  end;
  unused_flight := pg_temp.insert_shared_flight(10001, 34501);
  if (select amount_cents from flight_charge_shares where flight_log_id = unused_flight and payer_order = 1) <> 24500 then
    raise exception 'Custom amounts did not add up to the exact flight total';
  end if;
  delete from flight_logs where id = unused_flight;
  if exists (select 1 from flight_charge_shares where flight_log_id = unused_flight) then
    raise exception 'Deleting an unbilled flight left payer shares';
  end if;

  flight_id := pg_temp.insert_shared_flight(17250, 34501);
  if (select array_agg(amount_cents order by payer_order) from flight_charge_shares where flight_log_id = flight_id)
      is distinct from array[17251, 17250]::bigint[] then
    raise exception 'The half-cent remainder was not preserved';
  end if;
  if exists (select 1 from flight_logs where id = flight_id and
      (not has_shared_charge or shared_charge_request is not null or calculated_cost <> 345.01 or flight_duration <> 1)) then
    raise exception 'Shared billing changed the flight log or leaked the submission request';
  end if;
  begin
    insert into account_transactions values (flight_id, 345.01);
    raise exception 'Allowed a parent-level charge';
  exception when others then
    if sqlerrm not like 'Record payments against%' then raise; end if;
  end;
  update flight_logs set payment_status = 'paid' where id = flight_id;
  update flight_charge_shares set xero_invoice_status = 'PAID', amount_due_cents = 0, xero_contact_id = 'fixture-one'
    where flight_log_id = flight_id and payer_order = 1;
  if (select payment_status from flight_logs where id = flight_id) <> 'pending' then raise exception 'Settled both shares too early'; end if;
  update flight_charge_shares set xero_invoice_status = 'PAID', amount_due_cents = 0
    where flight_log_id = flight_id and payer_order = 2;
  if (select payment_status from flight_logs where id = flight_id) <> 'paid' then raise exception 'Both shares paid but parent not settled'; end if;

  begin
    delete from flight_logs where id = flight_id;
    raise exception 'Allowed deletion after invoicing started';
  exception when others then
    if sqlerrm not like 'This flight has shared Xero billing%' then raise; end if;
  end;
  if (select count(*) from queue_activity) <> 2 then
    raise exception 'Expected only the original single-payer flight to hit automatic billing';
  end if;
end $$;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000003","aal":"aal1"}', true);
do $$ begin
  if (select count(id) from flight_charge_shares) <> 1 then raise exception 'Second payer could see another share'; end if;
  if has_table_privilege('authenticated', 'flight_charge_shares', 'UPDATE') then raise exception 'Direct share update granted'; end if;
end $$;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000004","aal":"aal2"}', true);
do $$ begin
  if (select array_agg(payer_order) from (
    select payer_order from flight_charge_shares order by created_at desc, flight_log_id, payer_order
  ) as dashboard_rows) is distinct from array[1, 2]::smallint[] then
    raise exception 'Admin could not read both shares in dashboard order';
  end if;
end $$;
reset role;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001","aal":"aal2"}', true);
update financial_operation_controls set flight_invoicing_enabled = true;
update bookings set instructor_id = '00000000-0000-0000-0000-000000000001';
do $$
declare
  shared_flight uuid;
  scoped_flight flight_logs;
begin
  shared_flight := pg_temp.insert_shared_flight(25000, 50000, logged_dual => 0.5);
  if (select array_agg(amount_cents order by payer_order) from flight_charge_shares where flight_log_id = shared_flight)
      is distinct from array[25000, 25000]::bigint[] then
    raise exception 'Shared flight with a booked instructor did not use the full dual rate plus one levy';
  end if;
  if not exists (select 1 from flight_logs where id = shared_flight and dual_time = 0.5 and solo_time = 0.5) then
    raise exception 'Billing replaced the logged solo/dual split';
  end if;

  insert into flight_logs(student_id, aircraft_id, flight_type_id, booking_id, start_time,
    flight_duration, dual_time, solo_time, flight_billing_choice)
  values ('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000010',
    '00000000-0000-0000-0000-000000000011', '00000000-0000-0000-0000-000000000015', '2026-12-09 00:00Z',
    1, 0, 1, 'payg_no_credit')
  returning * into scoped_flight;
  if scoped_flight.calculated_cost is distinct from 485 or scoped_flight.solo_time is distinct from 1 then
    raise exception 'Supervised solo hire did not use the dual rate while preserving solo logbook time';
  end if;

  update bookings set instructor_id = null;
  insert into flight_logs(student_id, aircraft_id, flight_type_id, booking_id, start_time,
    flight_duration, dual_time, solo_time, external_instructor_name, flight_billing_choice)
  values ('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000010',
    '00000000-0000-0000-0000-000000000011', '00000000-0000-0000-0000-000000000015', '2026-12-09 00:00Z',
    1, 1, 0, 'Visiting instructor', 'payg_no_credit')
  returning * into scoped_flight;
  if scoped_flight.calculated_cost is distinct from 330.01 then
    raise exception 'External instruction did not use the solo hire rate';
  end if;
end $$;
set constraints all immediate;
rollback;
