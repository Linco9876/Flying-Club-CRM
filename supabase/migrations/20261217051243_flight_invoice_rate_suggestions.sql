alter table public.flight_logs add column invoice_rate_type_id uuid;
comment on column public.flight_logs.invoice_rate_type_id is
  'Optional billing rate suggested at logging or selected for the December review. Administrators confirm an applicable rate before invoicing.';

-- A pricing suggestion is payable only after the separate approval workflow.
-- Keep any existing charge, payment, invoice, allocation, or voucher intact.
with prepaid as (
  select id, count(*) over () as matching_types
  from public.flight_types where active and regexp_replace(lower(name), '[^a-z]', '', 'g') = 'prepaid'
)
update public.flight_logs f
set invoice_rate_type_id = prepaid.id
from prepaid
where f.start_time >= '2026-12-01 00:00 Australia/Sydney'::timestamptz
  and prepaid.matching_types = 1
  and f.start_time < '2027-01-01 00:00 Australia/Sydney'::timestamptz
  and f.is_test_mode is not true and f.stripe_mode is distinct from 'test'
  and f.financial_capture_suppressed and not f.has_shared_charge
  and f.flight_type_id is null and f.invoice_rate_type_id is null
  and coalesce(f.calculated_cost, 0) = 0 and coalesce(f.total_cost, 0) = 0
  and f.charge_split_status is null and f.payment_status is null
  and f.xero_invoice_id is null and f.xero_payment_id is null
  and f.stripe_payment_intent_id is null and f.stripe_checkout_session_id is null
  and not exists (select 1 from public.manual_flight_invoice_reviews m where m.flight_log_id = f.id)
  and not exists (select 1 from public.bookings b where b.id = f.booking_id and b.trial_flight_voucher_id is not null)
  and not exists (select 1 from public.account_transactions t where t.flight_log_id = f.id and t.verified_status is distinct from 'rejected')
  and exists (
    select 1 from public.aircraft_rates r
    where r.aircraft_id = f.aircraft_id and r.flight_type_id = prepaid.id
      and r.charge_type in ('tach', 'flat', 'per_pax')
  );
