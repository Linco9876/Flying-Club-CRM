-- Webhook receipts are consumed by the existing service-role Xero worker.
create index xero_webhook_events_pending_idx
  on public.xero_webhook_events (tenant_id, received_at, id)
  where signature_valid and status = 'pending';

create index xero_webhook_events_invoice_activity_idx
  on public.xero_webhook_events (tenant_id, received_at desc)
  where signature_valid and event_type in ('INVOICE', 'PAYMENT');

alter table public.flight_charge_shares
  add column xero_status_checked_at timestamptz;
