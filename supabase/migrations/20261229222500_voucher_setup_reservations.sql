-- One reservation per voucher account across every voucher, device and staff resend.
-- Only timestamps and attempt counts are retained. Recovery links stay in Auth.
create table public.trial_voucher_setup_reservations (
  user_id uuid primary key references public.users(id) on delete cascade,
  reserved_at timestamptz,
  window_started_at timestamptz not null,
  attempt_count integer not null check (attempt_count > 0)
);
alter table public.trial_voucher_setup_reservations enable row level security;
revoke all on public.trial_voucher_setup_reservations from public, anon, authenticated;
grant select, insert, update on public.trial_voucher_setup_reservations to service_role;
