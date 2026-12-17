-- Isolated minimal schema for the production migration's row-lock and RLS contracts.
create schema if not exists private;
create schema if not exists auth;
do $$begin
 if not exists(select 1 from pg_roles where rolname='anon') then create role anon; end if;
 if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
 if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role; end if;
end$$;
create function auth.role() returns text language sql as $$select current_setting('request.jwt.claim.role',true)$$;
create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table private.function_permission_manifest (
 signature text, function_name text, classification text, allowed_roles text[],
 security_definer boolean, fixed_search_path boolean, rationale text, reviewed_at date
);
create function private.assert_function_permission_manifest() returns void language plpgsql as $$ begin return; end; $$;
create table public.users(id uuid primary key, role text, is_active boolean);
create table public.user_roles(user_id uuid, role text);
create table public.financial_operation_controls(flight_invoicing_enabled boolean,flight_prepaid_allocation_enabled boolean);
create table public.bookings(id uuid primary key, trial_flight_voucher_id uuid);
create table public.account_transactions(flight_log_id uuid, verified_status text);
create table public.flight_logs(
 id uuid primary key, booking_id uuid, student_id uuid, aircraft_id uuid, instructor_id uuid,
 start_time timestamptz, end_time timestamptz, start_tach numeric, end_tach numeric, flight_duration numeric,
 dual_time numeric, solo_time numeric, passengers integer, external_instructor_name text,
 private_aircraft_registration text, private_aircraft_type text, payment_type text, flight_type_id uuid,
 calculated_cost numeric, total_cost numeric, aircraft_levy_amount numeric default 0,
 aircraft_levy_snapshot jsonb default '[]', has_shared_charge boolean default false,
 charge_split_status text, is_test_mode boolean default false, stripe_mode text, xero_payment_id uuid,
 stripe_payment_intent_id text, stripe_checkout_session_id text, financial_capture_suppressed boolean default true,
 charge_split jsonb, charge_split_gross numeric, xero_invoice_id uuid, xero_invoice_number text, xero_invoice_status text, payment_status text, comments text
);
