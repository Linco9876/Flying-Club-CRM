create table public.manual_membership_credit_requests (
 id uuid primary key,
 period_id uuid not null references public.membership_financial_periods(id),
 tenant_id text not null, invoice_id text not null, contact_id text not null,
 actor_id uuid not null references public.users(id),
 amount numeric(12,2) not null check(amount>0),
 expected_due numeric(12,2) not null check(expected_due>=amount),
 status text not null default 'processing' check(status in ('processing','succeeded','needs_review')),
 plan jsonb not null, allocations jsonb not null default '[]',
 result jsonb, error text, created_at timestamptz not null default now(), completed_at timestamptz
);
create unique index manual_membership_credit_unresolved on public.manual_membership_credit_requests(tenant_id,invoice_id) where status in ('processing','needs_review');
alter table public.manual_membership_credit_requests enable row level security;
revoke all on public.manual_membership_credit_requests from anon,authenticated;
grant select on public.manual_membership_credit_requests to authenticated;
create policy admin_read on public.manual_membership_credit_requests for select to authenticated using(public.current_user_is_admin());
grant select,insert,update on public.manual_membership_credit_requests to service_role;
