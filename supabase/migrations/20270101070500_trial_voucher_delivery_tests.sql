-- An operator registers a specific test Checkout and recipient before payment.
-- This cannot issue a voucher, make a booking or enter the accounting queue.
create table public.trial_voucher_delivery_tests (
  id uuid primary key,
  checkout_session_id text not null unique check (left(checkout_session_id, 8) = 'cs_test_'),
  product_id uuid not null,
  amount_cents integer not null check (amount_cents > 0),
  recipient_email text not null check (recipient_email = lower(trim(recipient_email)) and position('@' in recipient_email) > 1),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '48 hours',
  status text not null default 'pending' check (status in ('pending','sending','accepted','review')),
  stripe_event_id text unique,
  claimed_at timestamptz,
  accepted_at timestamptz,
  brevo_message_id text,
  failure text,
  check (expires_at > created_at and expires_at <= created_at + interval '72 hours'),
  check ((status = 'pending') = (claimed_at is null)),
  check ((status = 'accepted') = (accepted_at is not null))
);
alter table public.trial_voucher_delivery_tests enable row level security;
revoke all on public.trial_voucher_delivery_tests from public, anon, authenticated, service_role;
grant select, update (status, stripe_event_id, claimed_at, accepted_at, brevo_message_id, failure)
  on public.trial_voucher_delivery_tests to service_role;
