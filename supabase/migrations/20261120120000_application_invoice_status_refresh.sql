alter table public.membership_application_billing add column if not exists invoice_last_checked_at timestamptz;
