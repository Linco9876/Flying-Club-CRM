-- Server-only proof of which live Stripe account owns the verified endpoint.
-- No API keys or signing secrets are stored here. Existing connections are unchanged.
alter table public.stripe_connect_settings
  add column if not exists direct_webhook_endpoint_id text;
