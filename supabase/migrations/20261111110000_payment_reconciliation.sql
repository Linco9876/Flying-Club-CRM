-- Provider reversals are not prepaid wallet credits. Keep original receipts intact.
create table public.payment_reconciliation_cases (
 id uuid primary key default gen_random_uuid(),
 provider text not null check(provider='stripe'),
 provider_account text not null default '',
 mode text not null check(mode in ('test','live')),
 object_id text not null,
 kind text not null check(kind in ('refund','dispute')),
 payment_intent_id text,
 flight_log_id uuid references public.flight_logs(id),
 user_id uuid references public.users(id),
 invoice_id text,
 amount_cents bigint not null check(amount_cents>=0),
 currency text not null,
 provider_status text not null,
 last_event_created bigint not null,
 status text not null default 'open' check(status in ('open','resolved')),
 resolution text,
 accounting_reference text,
 resolved_by uuid references public.users(id),
 resolved_at timestamptz,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(provider,provider_account,mode,object_id)
);
create table public.payment_reconciliation_history (
 id uuid primary key default gen_random_uuid(),
 case_id uuid not null references public.payment_reconciliation_cases(id),
 event_id text,
 detail jsonb not null,
 actor_id uuid references public.users(id),
 created_at timestamptz not null default now(),
 unique(event_id)
);
alter table public.payment_reconciliation_cases enable row level security;
alter table public.payment_reconciliation_history enable row level security;
create policy admin_read on public.payment_reconciliation_cases for select to authenticated using(public.current_user_is_admin());
create policy admin_read on public.payment_reconciliation_history for select to authenticated using(public.current_user_is_admin());
revoke all on public.payment_reconciliation_cases,public.payment_reconciliation_history from anon,authenticated;
grant select on public.payment_reconciliation_cases,public.payment_reconciliation_history to authenticated;
grant all on public.payment_reconciliation_cases,public.payment_reconciliation_history to service_role;
create index payment_reconciliation_flight on public.payment_reconciliation_cases(flight_log_id) where status='open';
create index payment_reconciliation_invoice on public.payment_reconciliation_cases(invoice_id) where status='open';

create function public.record_payment_reversal(p_event jsonb) returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare c payment_reconciliation_cases; f flight_logs; eid text:=p_event->>'eventId';
begin
 perform pg_advisory_xact_lock(hashtextextended((p_event->>'account')||':'||(p_event->>'mode')||':'||(p_event->>'objectId'),0));
 select case_id into c.id from payment_reconciliation_history where event_id=eid;
 if found then return c.id; end if;
 select * into f from flight_logs where (stripe_payment_intent_id=p_event->>'paymentIntentId' or (nullif(p_event->>'invoiceId','') is not null and xero_invoice_id=p_event->>'invoiceId')) and stripe_mode=p_event->>'mode' limit 1;
 insert into payment_reconciliation_cases(provider,provider_account,mode,object_id,kind,payment_intent_id,flight_log_id,user_id,invoice_id,amount_cents,currency,provider_status,last_event_created)
 values('stripe',p_event->>'account',p_event->>'mode',p_event->>'objectId',p_event->>'kind',p_event->>'paymentIntentId',f.id,f.student_id,coalesce(f.xero_invoice_id,nullif(p_event->>'invoiceId','')),(p_event->>'amountCents')::bigint,p_event->>'currency',p_event->>'status',(p_event->>'created')::bigint)
 on conflict(provider,provider_account,mode,object_id) do nothing;
 select * into c from payment_reconciliation_cases where provider='stripe' and provider_account=p_event->>'account' and mode=p_event->>'mode' and object_id=p_event->>'objectId' for update;
 -- Every delivery is audited. Older deliveries cannot overwrite newer state.
 if (p_event->>'created')::bigint>=c.last_event_created then
 update payment_reconciliation_cases set
 amount_cents=(p_event->>'amountCents')::bigint,provider_status=p_event->>'status',last_event_created=(p_event->>'created')::bigint,
 flight_log_id=coalesce(f.id,c.flight_log_id),user_id=coalesce(f.student_id,c.user_id),invoice_id=coalesce(f.xero_invoice_id,c.invoice_id),
 status=case when c.provider_status is distinct from p_event->>'status' or c.amount_cents<>(p_event->>'amountCents')::bigint then 'open' else c.status end,
 updated_at=now() where id=c.id;
 end if;
 insert into payment_reconciliation_history(case_id,event_id,detail) values(c.id,eid,p_event);
 return c.id;
end $$;
revoke all on function public.record_payment_reversal(jsonb) from public,anon,authenticated;
grant execute on function public.record_payment_reversal(jsonb) to service_role;

create function public.resolve_payment_reconciliation(p_case_id uuid,p_note text,p_accounting_reference text,p_expected_updated_at timestamptz) returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare c payment_reconciliation_cases;
begin
 if not public.current_user_is_admin() or auth.jwt()->>'aal' is distinct from 'aal2' then raise exception 'Administrator two-factor authentication required.'; end if;
 if length(trim(coalesce(p_note,'')))<10 or length(trim(coalesce(p_accounting_reference,'')))<3 then raise exception 'Enter the reconciliation explanation and Xero reference (or a reason no accounting adjustment is needed).'; end if;
 select * into c from payment_reconciliation_cases where id=p_case_id for update;
 if not found then raise exception 'Reconciliation case not found.'; end if;
 if c.updated_at is distinct from p_expected_updated_at then raise exception 'This case changed. Refresh and review the latest provider event.'; end if;
 if c.status='resolved' then return; end if;
 if c.provider_status not in ('succeeded','failed','canceled','won','lost','warning_closed') then raise exception 'Wait for the refund or dispute to reach a final provider status.'; end if;
 update payment_reconciliation_cases set status='resolved',resolution=trim(p_note),accounting_reference=trim(p_accounting_reference),resolved_by=auth.uid(),resolved_at=now(),updated_at=now() where id=c.id;
 insert into payment_reconciliation_history(case_id,actor_id,detail) values(c.id,auth.uid(),jsonb_build_object('action','manual_reconciliation','note',trim(p_note),'accountingReference',trim(p_accounting_reference),'providerStatus',c.provider_status));
end $$;
revoke all on function public.resolve_payment_reconciliation(uuid,text,text,timestamptz) from public,anon;
grant execute on function public.resolve_payment_reconciliation(uuid,text,text,timestamptz) to authenticated,service_role;
insert into private.function_permission_manifest(signature,function_name,classification,allowed_roles,security_definer,fixed_search_path,rationale,reviewed_at) values
('public.record_payment_reversal(p_event jsonb)','record_payment_reversal','service_worker',array['service_role'],true,true,'Verified Stripe webhook ingestion; no wallet or payment mutations.',current_date),
('public.resolve_payment_reconciliation(p_case_id uuid, p_note text, p_accounting_reference text, p_expected_updated_at timestamp with time zone)','resolve_payment_reconciliation','staff_aal2',array['authenticated','service_role'],true,true,'Admin MFA audited manual reconciliation with optimistic concurrency.',current_date);

create table public.payment_allocation_recoveries (
 transaction_id uuid primary key references public.account_transactions(id),
 tenant_id text not null,
 allocation_id text not null,
 credit_id text not null,
 actor_id uuid not null references public.users(id),
 evidence jsonb not null,
 created_at timestamptz not null default now(),
 unique(tenant_id,allocation_id)
);
alter table public.payment_allocation_recoveries enable row level security;
create policy admin_read on public.payment_allocation_recoveries for select to authenticated using(public.current_user_is_admin());
revoke all on public.payment_allocation_recoveries from anon,authenticated;
grant select on public.payment_allocation_recoveries to authenticated;
grant all on public.payment_allocation_recoveries to service_role;
create function public.recover_verified_credit_allocation(p_transaction_id uuid,p_tenant_id text,p_allocation_id text,p_credit_id text,p_actor_id uuid,p_evidence jsonb) returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare t account_transactions; f flight_logs;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_tenant_id||':'||p_allocation_id,0));
 select * into t from account_transactions where id=p_transaction_id for update;
 if not found or t.type<>'flight_charge' or t.flight_log_id is null then raise exception 'Flight receipt not found.'; end if;
 if exists(select 1 from payment_allocation_recoveries where transaction_id=t.id and tenant_id=p_tenant_id and allocation_id=p_allocation_id) then return; end if;
 if t.xero_payment_id is not null or t.xero_sync_status not in ('needs_review','syncing') then raise exception 'Receipt is no longer awaiting reconciliation.'; end if;
 if not exists(select 1 from payment_methods where id=t.payment_method_id and system_key='pilot_account') then raise exception 'Receipt is not a prepaid allocation.'; end if;
 select * into f from flight_logs where id=t.flight_log_id for update;
 if f.xero_tenant_id is distinct from p_tenant_id or f.xero_invoice_id is distinct from p_evidence->>'invoiceId' or round(t.amount*100)<>(p_evidence->>'amountCents')::numeric then raise exception 'Receipt, tenant, invoice or amount changed. Review again.'; end if;
 if exists(select 1 from payment_reconciliation_cases where flight_log_id=f.id and status='open') then raise exception 'Resolve the refund or dispute first.'; end if;
 if exists(select 1 from account_transactions where id<>t.id and p_allocation_id=any(string_to_array(replace(coalesce(xero_payment_id,''),'credit-allocation:',''),','))) then raise exception 'Allocation is already attached to another receipt.'; end if;
 insert into payment_allocation_recoveries(transaction_id,tenant_id,allocation_id,credit_id,actor_id,evidence) values(t.id,p_tenant_id,p_allocation_id,p_credit_id,p_actor_id,p_evidence);
 update account_transactions set verified_status='verified',xero_payment_id='credit-allocation:'||p_allocation_id,xero_invoice_id=f.xero_invoice_id,xero_tenant_id=p_tenant_id,xero_sync_status='synced',xero_sync_error=null,xero_synced_at=now() where id=t.id;
end $$;
revoke all on function public.recover_verified_credit_allocation(uuid,text,text,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.recover_verified_credit_allocation(uuid,text,text,text,uuid,jsonb) to service_role;
insert into private.function_permission_manifest(signature,function_name,classification,allowed_roles,security_definer,fixed_search_path,rationale,reviewed_at) values
('public.recover_verified_credit_allocation(p_transaction_id uuid, p_tenant_id text, p_allocation_id text, p_credit_id text, p_actor_id uuid, p_evidence jsonb)','recover_verified_credit_allocation','service_worker',array['service_role'],true,true,'Persist an existing allocation only after server-side Xero verification; does not spend credit.',current_date);
