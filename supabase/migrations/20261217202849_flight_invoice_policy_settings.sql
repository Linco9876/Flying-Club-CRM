alter table public.xero_sync_settings
  add column manual_flight_posting_enabled boolean not null default true,
  add column manual_flight_credit_enabled boolean not null default true,
  add column manual_flight_delivery_enabled boolean not null default true,
  add column flight_invoice_status_sync_enabled boolean not null default true,
  add column flight_invoice_due_days smallint not null default 0
    check (flight_invoice_due_days between 0 and 90);

alter table public.manual_flight_invoice_reviews
  add column xero_status_checked_at timestamptz;
