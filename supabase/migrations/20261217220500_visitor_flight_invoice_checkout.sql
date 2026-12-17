alter table public.xero_invoice_portal_payments
  alter column user_id drop not null,
  add column visitor_flight_log_id uuid references public.flight_logs(id) on delete restrict,
  add constraint xero_invoice_payment_payer_check
    check ((user_id is not null) <> (visitor_flight_log_id is not null));

comment on column public.xero_invoice_portal_payments.visitor_flight_log_id is
  'One-off visitor checkout for a specific approved flight invoice. Visitor payments are staff-only under existing RLS.';
