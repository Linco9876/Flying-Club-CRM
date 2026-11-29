-- New submissions only. This switch does not enable any other billing workflow.
alter table public.membership_settings add column application_invoicing_enabled boolean not null default false;
create table public.membership_application_billing (
 application_id uuid primary key references public.membership_applications(id),
 user_id uuid not null references public.users(id),
 financial_year_start date not null, financial_year_end date not null,
 fee_amount numeric(12,2) not null, donation_amount numeric(12,2) not null default 0,
 amount numeric(12,2) not null check(amount>=0), due_date date not null,
 status text not null default 'queued' check(status in ('queued','processing','invoiced','needs_review','cancelled','no_fee')),
 attempts integer not null default 0, next_attempt_at timestamptz not null default now(),
 tenant_id text, contact_id text, invoice_id text, invoice_number text, invoice_status text, amount_outstanding numeric(12,2),
 invoice_evidence jsonb, online_invoice_url text,
 email_status text not null default 'queued' check(email_status in ('queued','sending','sent','failed','unknown','not_required')),
 email_provider_id text, emailed_at timestamptz, error text,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(tenant_id,invoice_id)
);
alter table public.membership_application_billing enable row level security;
revoke all on public.membership_application_billing from anon,authenticated;
grant select on public.membership_application_billing to authenticated;
grant all on public.membership_application_billing to service_role;
create policy own_or_admin on public.membership_application_billing for select to authenticated using(user_id=auth.uid() or public.current_user_is_admin());

-- Auth signup must never submit an application, even from an old client.
create or replace function public.create_membership_application_for_new_user() returns trigger
language plpgsql security definer set search_path=public as $$ begin return new; end $$;

create function public.queue_submitted_membership_invoice() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare fy record; fee numeric; enabled boolean;
begin
 select application_invoicing_enabled into enabled from membership_settings where id=true;
 if not enabled then return new; end if;
 if not exists(select 1 from auth.users where id=new.user_id and email_confirmed_at is not null) then raise exception 'Verify your email before submitting a membership application'; end if;
 select * into fy from membership_financial_year_bounds((now() at time zone 'Australia/Sydney')::date);
 fee:=membership_period_amount(new.membership_class_id,(now() at time zone 'Australia/Sydney')::date);
 insert into membership_application_billing(application_id,user_id,financial_year_start,financial_year_end,fee_amount,amount,due_date,status,email_status)
 values(new.id,new.user_id,fy.financial_year_start,fy.financial_year_end,fee,fee,(now() at time zone 'Australia/Sydney')::date+14,case when fee>0 then 'queued' else 'no_fee' end,case when fee>0 then 'queued' else 'not_required' end);
 return new;
end $$;
revoke all on function public.queue_submitted_membership_invoice() from public,anon,authenticated;
create trigger queue_submitted_membership_invoice after insert on public.membership_applications for each row execute function public.queue_submitted_membership_invoice();

create function public.membership_application_quote(p_class_code text,p_donation numeric default 0) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare c membership_classes%rowtype; s membership_settings%rowtype; fee numeric; fy record;
begin
 if auth.uid() is null then raise exception 'Sign in first'; end if;
 select * into strict c from membership_classes where code=p_class_code and is_active and code<>'life';
 select * into strict s from membership_settings where id=true;
 if p_donation<0 or p_donation>100000 or p_donation<>round(p_donation,2) or (p_donation>0 and (not s.scholarship_contribution_available or p_donation<s.scholarship_minimum_amount)) then raise exception 'Invalid scholarship contribution'; end if;
 fee:=membership_period_amount(c.id,(now() at time zone 'Australia/Sydney')::date);
 select * into fy from membership_financial_year_bounds((now() at time zone 'Australia/Sydney')::date);
 return jsonb_build_object('fee',fee,'donation',p_donation,'total',fee+p_donation,'yearStart',fy.financial_year_start,'yearEnd',fy.financial_year_end,'enabled',s.application_invoicing_enabled);
end $$;
revoke all on function public.membership_application_quote(text,numeric) from public,anon;
grant execute on function public.membership_application_quote(text,numeric) to authenticated,service_role;

create function public.submit_membership_application_with_invoice(p_application jsonb) returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare a uuid; q jsonb; donation numeric:=coalesce((p_application->>'donation')::numeric,0);
begin
 if not exists(select 1 from auth.users where id=auth.uid() and email_confirmed_at is not null) then raise exception 'Verify your email first'; end if;
 perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,0));
 q:=membership_application_quote(p_application->>'classCode',donation);
 if (q->>'total')::numeric is distinct from (p_application->>'expectedTotal')::numeric then raise exception 'The membership fee changed. Refresh and review the total before submitting'; end if;
 a:=submit_membership_application(p_membership_class_code=>p_application->>'classCode',p_residential_address=>p_application->>'address',p_service_address=>p_application->>'serviceAddress',p_date_of_birth=>(p_application->>'dateOfBirth')::date,p_guardian_name=>p_application->>'guardianName',p_guardian_consent=>coalesce((p_application->>'guardianConsent')::boolean,false),p_supports_club_purposes=>coalesce((p_application->>'accepted')::boolean,false),p_agrees_to_constitution=>coalesce((p_application->>'accepted')::boolean,false),p_agrees_to_member_guarantee=>coalesce((p_application->>'accepted')::boolean,false),p_agrees_to_code_of_conduct=>coalesce((p_application->>'accepted')::boolean,false),p_agrees_to_members_manual=>coalesce((p_application->>'accepted')::boolean,false),p_privacy_notice_accepted=>coalesce((p_application->>'privacyAccepted')::boolean,false),p_privacy_notice_version=>p_application->>'privacyVersion',p_acknowledged_document_ids=>array(select jsonb_array_elements_text(p_application->'documentIds')::uuid),p_applicant_name=>p_application->>'name',p_phone=>p_application->>'phone',p_update_profile=>true);
 update membership_application_billing set donation_amount=donation,amount=fee_amount+donation,status=case when fee_amount+donation>0 then 'queued' else 'no_fee' end,email_status=case when fee_amount+donation>0 then 'queued' else 'not_required' end where application_id=a;
 return a;
end $$;
revoke all on function public.submit_membership_application_with_invoice(jsonb) from public,anon;
grant execute on function public.submit_membership_application_with_invoice(jsonb) to authenticated,service_role;

create function public.attach_membership_application_invoice(p_application_id uuid) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
declare b membership_application_billing%rowtype; m club_memberships%rowtype; p membership_financial_periods%rowtype;
begin
 select * into b from membership_application_billing where application_id=p_application_id;
 if not found then return; end if;
 select * into m from club_memberships where application_id=p_application_id;
 if not found then return; end if;
 select * into p from membership_financial_periods where membership_id=m.id and financial_year_start=b.financial_year_start for update;
 if not found then raise exception 'Application membership year requires review'; end if;
 if p.xero_invoice_id is not null and p.xero_invoice_id is distinct from b.invoice_id then raise exception 'A different membership invoice is already linked'; end if;
 update membership_financial_periods set amount_due=b.amount,membership_fee_amount=b.fee_amount,scholarship_contribution_amount=b.donation_amount,due_date=b.due_date,
 xero_invoice_id=b.invoice_id,xero_invoice_number=b.invoice_number,xero_invoice_status=b.invoice_status,xero_amount_due=b.amount_outstanding,
 xero_tenant_id=b.tenant_id,xero_origin_verified=b.invoice_id is not null,xero_last_synced_at=case when b.invoice_id is not null then now() else null end,
 fee_disposition=case when b.amount=0 then 'fee_exempt' when b.invoice_status='PAID' and b.amount_outstanding=0 then 'paid' when b.invoice_id is not null then 'invoiced' else 'invoice_required' end,
 financially_cleared_at=case when b.amount=0 or (b.invoice_status='PAID' and b.amount_outstanding=0) then coalesce(financially_cleared_at,now()) else null end,updated_at=now() where id=p.id;
end $$;
revoke all on function public.attach_membership_application_invoice(uuid) from public,anon,authenticated;
grant execute on function public.attach_membership_application_invoice(uuid) to service_role;

do $migration$
declare d text; marker text:='  -- A server-verified recovery only attaches an existing Xero allocation.';
begin
 d:=pg_get_functiondef('public.bind_new_xero_reference_to_tenant()'::regprocedure);
 if position(marker in d)=0 then raise exception 'Unexpected containment trigger'; end if;
 d:=replace(d,marker,$branch$
  if tg_table_name='membership_financial_periods' and connection_row.tenant_id=connection_row.expected_tenant_id and connection_row.disconnected_at is null and exists(
    select 1 from public.membership_application_billing b join public.club_memberships m on m.application_id=b.application_id join public.users u on u.id=m.user_id
    where m.id=(to_jsonb(new)->>'membership_id')::uuid and b.user_id=m.user_id and b.tenant_id=connection_row.tenant_id and b.contact_id=u.xero_contact_id
    and b.invoice_id=to_jsonb(new)->>'xero_invoice_id' and b.invoice_evidence->>'InvoiceID'=b.invoice_id and b.invoice_evidence->'Contact'->>'ContactID'=b.contact_id
    and b.invoice_evidence->>'Type'='ACCREC' and b.invoice_evidence->>'Status' in ('AUTHORISED','PAID') and (b.invoice_evidence->>'Total')::numeric=b.amount and b.amount=(to_jsonb(new)->>'amount_due')::numeric
  ) then new.xero_tenant_id:=connection_row.tenant_id; new.xero_origin_verified:=true; return new; end if;
$branch$||marker);execute d;
 d:=pg_get_functiondef('public.commence_membership_application_internal(uuid,text,uuid)'::regprocedure);
 d:=replace(d,'  return v_membership_id;','  perform public.attach_membership_application_invoice(v_app.id);'||chr(10)||'  return v_membership_id;');execute d;
end $migration$;
