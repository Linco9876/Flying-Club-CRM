create table public.membership_verified_invoice_links (
 id uuid primary key default gen_random_uuid(),
 period_id uuid not null references public.membership_financial_periods(id),
 tenant_id text not null, invoice_id text not null, contact_id text not null,
 invoice_number text not null, invoice_total numeric(12,2) not null check(invoice_total>0),
 paid_at timestamptz not null, evidence jsonb not null,
 actor_id uuid not null references public.users(id), verified_at timestamptz not null default now(),
 unique(tenant_id,invoice_id),
 check(evidence->>'type'='ACCREC' and evidence->>'status'='PAID' and (evidence->>'amountDue')::numeric=0)
);
alter table public.membership_verified_invoice_links enable row level security;
revoke all on public.membership_verified_invoice_links from anon,authenticated;
grant select on public.membership_verified_invoice_links to authenticated;
create policy admin_read on public.membership_verified_invoice_links for select to authenticated using(public.current_user_is_admin());
grant select,insert on public.membership_verified_invoice_links to service_role;

do $migration$
declare definition text; marker text := '  -- A server-verified recovery only attaches an existing Xero allocation.';
begin
 definition:=pg_get_functiondef('public.bind_new_xero_reference_to_tenant()'::regprocedure);
 if position(marker in definition)=0 then raise exception 'Expected invoice containment trigger version not found'; end if;
 definition:=replace(definition,marker,$branch$
  -- Attach a verified existing paid membership invoice without enabling posting.
  if tg_table_name='membership_financial_periods' and auth.role()='service_role'
    and connection_row.tenant_id=connection_row.expected_tenant_id
    and connection_row.disconnected_at is null
    and exists (
      select 1 from public.membership_verified_invoice_links v
      join public.club_memberships m on m.id=(to_jsonb(new)->>'membership_id')::uuid
      join public.users u on u.id=m.user_id
      where v.period_id=(to_jsonb(new)->>'id')::uuid
        and v.tenant_id=connection_row.tenant_id
        and v.invoice_id=to_jsonb(new)->>'xero_invoice_id'
        and v.contact_id=u.xero_contact_id
        and v.invoice_total=(to_jsonb(new)->>'amount_due')::numeric
        and v.evidence->>'invoiceId'=v.invoice_id
        and v.evidence->'contact'->>'contactId'=v.contact_id
        and v.evidence->>'status'='PAID'
        and v.evidence->>'type'='ACCREC'
        and (v.evidence->>'amountDue')::numeric=0
        and (v.evidence->>'total')::numeric=v.invoice_total
        and to_jsonb(new)->>'xero_invoice_status'='PAID'
        and to_jsonb(new)->>'fee_disposition'='paid'
        and (to_jsonb(new)->>'xero_amount_due')::numeric=0
    ) then
    new.xero_tenant_id:=connection_row.tenant_id;
    new.xero_origin_verified:=true;
    return new;
  end if;
$branch$||marker);
 execute definition;
end $migration$;
