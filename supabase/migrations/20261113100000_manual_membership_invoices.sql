create table public.manual_membership_invoice_requests (
 period_id uuid primary key references public.membership_financial_periods(id),
 tenant_id text not null, contact_id text not null, actor_id uuid not null references public.users(id),
 amount numeric(12,2) not null check(amount>0), due_date date not null,
 invoice_id text, invoice_number text, evidence jsonb,
 created_at timestamptz not null default now(), completed_at timestamptz
);
alter table public.manual_membership_invoice_requests enable row level security;
revoke all on public.manual_membership_invoice_requests from anon,authenticated;
grant select on public.manual_membership_invoice_requests to authenticated;
create policy admin_read on public.manual_membership_invoice_requests for select to authenticated using(public.current_user_is_admin());
grant select,insert,update on public.manual_membership_invoice_requests to service_role;
do $migration$
declare definition text; marker text := '  -- A server-verified recovery only attaches an existing Xero allocation.';
begin
 definition:=pg_get_functiondef('public.bind_new_xero_reference_to_tenant()'::regprocedure);
 if position(marker in definition)=0 then raise exception 'Expected containment trigger version not found'; end if;
 definition:=replace(definition,marker,$branch$
  -- Explicit manual membership invoices do not enable automatic posting.
  if tg_table_name='membership_financial_periods' and auth.role()='service_role'
    and connection_row.tenant_id=connection_row.expected_tenant_id
    and connection_row.disconnected_at is null
    and exists (
      select 1 from public.manual_membership_invoice_requests r
      join public.club_memberships m on m.id=(to_jsonb(new)->>'membership_id')::uuid
      join public.users u on u.id=m.user_id
      where r.period_id=(to_jsonb(new)->>'id')::uuid
        and r.tenant_id=connection_row.tenant_id and r.contact_id=u.xero_contact_id
        and r.invoice_id=to_jsonb(new)->>'xero_invoice_id'
        and r.amount=(to_jsonb(new)->>'amount_due')::numeric
        and r.evidence->>'InvoiceID'=r.invoice_id
        and r.evidence->'Contact'->>'ContactID'=r.contact_id
        and r.evidence->>'Type'='ACCREC'
        and r.evidence->>'Status' in ('AUTHORISED','PAID')
        and (r.evidence->>'Total')::numeric=r.amount
        and to_jsonb(new)->>'xero_invoice_status'=r.evidence->>'Status'
    ) then
      new.xero_tenant_id:=connection_row.tenant_id;
      new.xero_origin_verified:=true;
      return new;
    end if;
$branch$||marker);
 execute definition;
end $migration$;
