\set ON_ERROR_STOP on
create schema private;
create function private.assert_function_permission_manifest() returns void language sql as 'select null::void';

create table public.flight_types(id uuid primary key, name text not null, active boolean not null);
create table public.ground_session_description_options(id uuid primary key, name text, pricing_mode text, fixed_rate numeric, active boolean);
create table public.ground_session_rates(id uuid default gen_random_uuid(), description_option_id uuid, flight_type_id uuid, enabled boolean, hourly_rate numeric);
create table public.ground_session_logs(
  id uuid primary key default gen_random_uuid(), booking_id uuid, start_time timestamptz not null default now(), duration_hours numeric not null,
  description_option_id uuid not null, flight_type_id uuid, calculated_cost numeric, payment_type text,
  payment_status text, financial_capture_suppressed boolean not null default false,
  xero_invoice_id text, xero_origin_verified boolean not null default false, training_record_status text,
  updated_at timestamptz not null default now()
);
create function public.apply_ground_session_rate_matrix() returns trigger language plpgsql as 'begin return new; end';
revoke all on function public.apply_ground_session_rate_matrix() from public, anon, authenticated, service_role;
create trigger ground_session_logs_apply_rate_matrix before insert or update on public.ground_session_logs
for each row execute function public.apply_ground_session_rate_matrix();

insert into flight_types values ('00000000-0000-0000-0000-000000000001', 'Pre-Paid', true),
  ('00000000-0000-0000-0000-000000000002', 'PAYG', true), ('00000000-0000-0000-0000-000000000003', 'Inactive', false);
insert into ground_session_description_options values
  ('00000000-0000-0000-0000-000000000011', 'Exam', 'fixed', 140, true),
  ('00000000-0000-0000-0000-000000000012', 'Ground training', 'flight_type_hourly', 0, true),
  ('00000000-0000-0000-0000-000000000013', 'Free briefing', 'fixed', 0, true);
insert into ground_session_rates (description_option_id, flight_type_id, enabled, hourly_rate) values
  ('00000000-0000-0000-0000-000000000012', '00000000-0000-0000-0000-000000000001', true, 100.02),
  ('00000000-0000-0000-0000-000000000012', '00000000-0000-0000-0000-000000000002', true, 120);
insert into ground_session_logs (id, duration_hours, description_option_id, calculated_cost, payment_type) values
  ('00000000-0000-0000-0000-000000000099', 1, '00000000-0000-0000-0000-000000000011', 140, 'Cash');

\ir ../../supabase/migrations/20261218043015_ground_session_invoice_approval.sql

grant select, insert, update, delete on public.ground_session_logs to authenticated, service_role;
set role authenticated;
insert into ground_session_logs (id, booking_id, duration_hours, description_option_id, flight_type_id, calculated_cost) values
  ('00000000-0000-0000-0000-000000000021', '00000000-0000-0000-0000-000000000031', 0.2, '00000000-0000-0000-0000-000000000012', '00000000-0000-0000-0000-000000000001', 25.01),
  ('00000000-0000-0000-0000-000000000022', null, 1.25, '00000000-0000-0000-0000-000000000011', '00000000-0000-0000-0000-000000000002', 140),
  ('00000000-0000-0000-0000-000000000023', null, 0.25, '00000000-0000-0000-0000-000000000013', null, 0);

do $$
begin
  if not exists (
    select from ground_session_logs where id = '00000000-0000-0000-0000-000000000021'
      and calculated_cost = 25.01 and duration_hours = 0.25 and billing_unit_amount = 100.02
      and billing_prepaid and payment_status = 'pending' and payment_type is null
      and xero_invoice_id is null and invoice_approval is null
  ) then raise exception 'Prepaid selection did not save the correct unpaid rate snapshot.'; end if;
  if not exists (
    select from ground_session_logs where id = '00000000-0000-0000-0000-000000000023'
      and calculated_cost = 0 and payment_status = 'free'
  ) then raise exception 'The free briefing was incorrectly billed.'; end if;
  if not exists (
    select from ground_session_logs where id = '00000000-0000-0000-0000-000000000099'
      and payment_type = 'Cash' and billing_pricing_mode is null
  ) then raise exception 'The legacy charge was silently migrated.'; end if;
  begin
    update ground_session_logs set calculated_cost = 99 where id = '00000000-0000-0000-0000-000000000021';
    raise exception 'Incorrect cost was accepted.';
  exception when raise_exception then
    if sqlerrm not like 'The ground-session charge changed.%' then raise; end if;
  end;
  begin
    update ground_session_logs set invoice_approval = '{"approved":true}' where id = '00000000-0000-0000-0000-000000000021';
    raise exception 'A direct user write approved an invoice.';
  exception when raise_exception then
    if sqlerrm not like 'Ground-session invoice and payment details%' then raise; end if;
  end;
  begin
    update ground_session_logs set flight_type_id = '00000000-0000-0000-0000-000000000003' where id = '00000000-0000-0000-0000-000000000022';
    raise exception 'An inactive payment type was accepted.';
  exception when raise_exception then
    if sqlerrm not like 'Select an available Payment Type%' then raise; end if;
  end;
  begin
    insert into ground_session_logs (booking_id, duration_hours, description_option_id, flight_type_id, calculated_cost)
    values ('00000000-0000-0000-0000-000000000031', 1, '00000000-0000-0000-0000-000000000012', '00000000-0000-0000-0000-000000000002', 120);
    raise exception 'The same booking received two charges.';
  exception when unique_violation then null;
  end;
end
$$;

set role service_role;
update ground_session_logs set invoice_approval = '{"approved":true}' where id = '00000000-0000-0000-0000-000000000021';
update ground_session_logs set xero_invoice_id = 'fake-xero-id', xero_invoice_synced_at = now(), xero_payment_id = 'fixture-credit',
  xero_payment_synced_at = now(), xero_last_synced_at = now(), xero_origin_verified = true, payment_status = 'paid' where id = '00000000-0000-0000-0000-000000000021';

set role authenticated;
update ground_session_logs set training_record_status = 'complete' where id = '00000000-0000-0000-0000-000000000021';
do $$
begin
  begin
    update ground_session_logs set duration_hours = .5, calculated_cost = 50.01
    where id = '00000000-0000-0000-0000-000000000021';
    raise exception 'Approved rate was edited.';
  exception when raise_exception then
    if sqlerrm not like 'Review the approved invoice%' then raise; end if;
  end;
  begin
    delete from ground_session_logs where id = '00000000-0000-0000-0000-000000000021';
    raise exception 'Approved log was deleted.';
  exception when raise_exception then
    if sqlerrm not like 'This ground session has an approved%' then raise; end if;
  end;
end
$$;
reset role;
