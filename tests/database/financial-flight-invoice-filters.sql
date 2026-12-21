-- Extend the isolated invoice schema with the fields used by the queue.
alter table public.users add column name text;
alter table public.bookings add column is_guest_booking boolean, add column guest_name text, add column casual_contact_id uuid;
create table public.aircraft(id uuid primary key, registration text);
create table public.casual_contacts(id uuid primary key, xero_contact_id uuid);
create table public.xero_invoice_portal_payments(visitor_flight_log_id uuid, status text);
create table public.flight_charge_shares(
  flight_log_id uuid, xero_invoice_id uuid, xero_invoice_status text,
  amount_due_cents integer, credit_review_required boolean not null default false
);

\ir ../../supabase/migrations/20261221020306_financial_flight_invoice_filters.sql
\ir ../../supabase/migrations/20261221053653_allow_multiple_flight_invoice_statuses.sql
\ir ../../supabase/migrations/20261221073419_classify_shared_flight_invoice_status.sql

do $$
declare
  pilot_id uuid := gen_random_uuid();
  visitor_booking uuid := gen_random_uuid();
  aircraft_id uuid := gen_random_uuid();
  pilot_flight uuid := gen_random_uuid();
  visitor_flight uuid := gen_random_uuid();
  paid_flight uuid := gen_random_uuid();
  voided_flight uuid := gen_random_uuid();
  draft_flight uuid := gen_random_uuid();
  outstanding_flight uuid := gen_random_uuid();
  excluded_flight uuid := gen_random_uuid();
  prepaid_rate uuid := gen_random_uuid();
  payload jsonb;
begin
  insert into public.users(id, name) values (pilot_id, 'Morgan Example');
  insert into public.aircraft values (aircraft_id, 'VH-ZZZ');
  insert into public.bookings(id, is_guest_booking, guest_name) values (visitor_booking, true, 'Jamie Example');
  insert into public.flight_types values (prepaid_rate, 'Pre-Paid', true);
  insert into public.flight_logs(id, start_time)
    select gen_random_uuid(), timestamptz '2027-01-10 07:00+11' + n * interval '1 minute'
    from generate_series(1, 52) n;
  insert into public.flight_logs(id, start_time, student_id, aircraft_id, booking_id, invoice_rate_type_id, is_test_mode) values
    (pilot_flight, '2027-01-10 23:59+11', pilot_id, aircraft_id, null, prepaid_rate, false),
    (visitor_flight, '2027-01-11 00:00+11', pilot_id, aircraft_id, visitor_booking, prepaid_rate, false),
    (paid_flight, '2027-01-11 00:01+11', pilot_id, aircraft_id, null, prepaid_rate, false),
    (voided_flight, '2027-01-11 00:02+11', pilot_id, aircraft_id, null, prepaid_rate, false),
    (draft_flight, '2027-01-11 00:03+11', pilot_id, aircraft_id, null, prepaid_rate, false),
    (outstanding_flight, '2027-01-11 00:04+11', pilot_id, aircraft_id, null, prepaid_rate, false),
    (excluded_flight, '2027-01-11 00:05+11', pilot_id, aircraft_id, null, prepaid_rate, false),
    (gen_random_uuid(), '2027-01-10 12:00+11', pilot_id, aircraft_id, null, prepaid_rate, true);
  insert into public.manual_flight_invoice_reviews
    (flight_log_id, status, quote, xero_invoice_number, xero_invoice_status, xero_amount_due_cents) values
    (paid_flight, 'invoiced', '{"mode":"payg"}', 'INV-12345', 'PAID', 0),
    (voided_flight, 'invoiced', '{"rateName":"PAYG"}', 'INV-54321', 'VOIDED', 0),
    (draft_flight, 'invoiced', '{"mode":"payg"}', 'INV-20001', 'DRAFT', 7500),
    (outstanding_flight, 'invoiced', '{"mode":"payg"}', 'INV-20002', 'AUTHORISED', 7500),
    (excluded_flight, 'excluded', null, null, null, null);

  payload := public.filter_manual_flight_invoices(null, null, null, '2027-01-10', '2027-01-10', 0);
  if (payload->>'total')::integer <> 53 or jsonb_array_length(payload->'ids') <> 50 then
    raise exception 'Date filter must count matches across pages, exclude test flights and use Bendigo time.';
  end if;
  payload := public.filter_manual_flight_invoices(null, null, null, '2027-01-10', '2027-01-10', 1);
  if jsonb_array_length(payload->'ids') <> 3 or payload->'ids'->>2 <> pilot_flight::text then
    raise exception 'Filtering must preserve start-time order on subsequent pages.';
  end if;
  payload := public.filter_manual_flight_invoices('morgan example', 'awaiting', 'prepaid', '2027-01-10', '2027-01-10', 0);
  if payload->'ids' is distinct from jsonb_build_array(pilot_flight) then
    raise exception 'Combined filters must find the pilot even when the flight was outside the first page.';
  end if;
  payload := public.filter_manual_flight_invoices('jamie example', 'awaiting', null, null, null, 0);
  if payload->'ids' is distinct from jsonb_build_array(visitor_flight)
    or (public.filter_manual_flight_invoices('jamie example', null, 'prepaid', null, null, 0)->>'total')::integer <> 0 then
    raise exception 'Visitor search must use the guest name and skip unavailable Pre-Paid rates.';
  end if;
  if public.filter_manual_flight_invoices('inv-12345', 'paid', 'payg', null, null, 0)->'ids' is distinct from jsonb_build_array(paid_flight)
    or public.filter_manual_flight_invoices('vh-zzz', 'attention', 'payg', null, null, 0)->'ids' is distinct from jsonb_build_array(voided_flight) then
    raise exception 'Use the approved rate, and distinguish paid invoices from voided invoices.';
  end if;
  payload := public.filter_manual_flight_invoices('morgan example', 'awaiting,attention', 'payg', '2027-01-11', '2027-01-11', 0);
  if (payload->>'total')::integer <> 2 or payload->'ids' is distinct from jsonb_build_array(voided_flight, draft_flight) then
    raise exception 'Selected statuses must combine with OR, while search, billing and dates narrow the results.';
  end if;
  payload := public.filter_manual_flight_invoices(null, 'attention,awaiting,attention', null, '2027-01-10', '2027-01-11', 1);
  if (payload->>'total')::integer <> 56 or jsonb_array_length(payload->'ids') <> 6
    or payload->'ids'->>2 <> pilot_flight::text or payload->'ids'->>5 <> draft_flight::text then
    raise exception 'Multiple statuses must count and page the union in chronological order without duplicate records.';
  end if;
  if has_function_privilege('authenticated', 'public.filter_manual_flight_invoices(text,text,text,date,date,integer)', 'execute')
    or not has_function_privilege('service_role', 'public.filter_manual_flight_invoices(text,text,text,date,date,integer)', 'execute') then
    raise exception 'Flight invoice filters must remain service-only.';
  end if;
end $$;

do $$
declare
  shared_flight uuid := gen_random_uuid();
  payer_invoice uuid := gen_random_uuid();
begin
  insert into public.flight_logs(id, start_time, has_shared_charge, payment_status, financial_capture_suppressed)
    values (shared_flight, '2027-01-12 11:00+11', true, 'paid', false);
  if public.filter_manual_flight_invoices(null, 'attention', null, '2027-01-12', '2027-01-12', 0)->'ids'
    is distinct from jsonb_build_array(shared_flight) then
    raise exception 'A shared flight with missing shares requires attention.';
  end if;

  insert into public.flight_charge_shares(flight_log_id,xero_invoice_id,xero_invoice_status,amount_due_cents) values
    (shared_flight, payer_invoice, 'PAID', 0), (shared_flight, null, null, null);
  if public.filter_manual_flight_invoices(null, 'awaiting', null, '2027-01-12', '2027-01-12', 0)->'ids'
    is distinct from jsonb_build_array(shared_flight) then
    raise exception 'A shared flight with one payer still to invoice awaits approval.';
  end if;

  update public.flight_charge_shares set xero_invoice_id=gen_random_uuid(), xero_invoice_status='AUTHORISED', amount_due_cents=27675
    where flight_log_id=shared_flight and xero_invoice_id is null;
  if public.filter_manual_flight_invoices(null, 'outstanding', null, '2027-01-12', '2027-01-12', 0)->'ids'
    is distinct from jsonb_build_array(shared_flight) then
    raise exception 'One outstanding payer keeps a shared balance open.';
  end if;

  update public.flight_charge_shares set xero_invoice_status='PAID', amount_due_cents=0 where flight_log_id=shared_flight;
  if public.filter_manual_flight_invoices(null, 'paid', null, '2027-01-12', '2027-01-12', 0)->'ids'
    is distinct from jsonb_build_array(shared_flight)
    or public.filter_manual_flight_invoices(null, 'attention', null, '2027-01-12', '2027-01-12', 0)->>'total' <> '0' then
    raise exception 'Two paid invoices must leave Needs attention and appear under Paid.';
  end if;

  update public.flight_charge_shares set credit_review_required=true where xero_invoice_id=payer_invoice;
  if public.filter_manual_flight_invoices(null, 'attention', null, '2027-01-12', '2027-01-12', 0)->'ids'
    is distinct from jsonb_build_array(shared_flight) then
    raise exception 'A genuine credit hold on either share still requires attention.';
  end if;
  if has_table_privilege('authenticated', 'public.shared_flight_invoice_statuses', 'select')
    or not has_table_privilege('service_role', 'public.shared_flight_invoice_statuses', 'select') then
    raise exception 'Shared invoice status must stay behind the service-only queue.';
  end if;
end $$;
