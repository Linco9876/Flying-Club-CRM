-- Match the production invoice ID types and protected projection fields.
truncate public.flight_logs cascade;
alter table public.flight_logs add column xero_invoice_synced_at timestamptz,
  add column xero_tenant_id text, add column xero_origin_verified boolean default false,
  add column stripe_payment_status text, add column xero_sync_status text;
alter table public.flight_logs add constraint flight_logs_suppressed_financial_fields_check check (true);

\ir ../../supabase/migrations/20261217052835_flight_invoice_payment_preferences.sql

do $$
declare
  flight_id uuid := 'f1000000-0000-4000-8000-000000000001';
  invoice_id text := 'f2000000-0000-4000-8000-000000000001';
  token uuid := 'f3000000-0000-4000-8000-000000000001';
  tenant text := 'f4000000-0000-4000-8000-000000000001';
  quote jsonb := jsonb_build_object('tenantId', tenant);
  saved public.manual_flight_invoice_reviews;
begin
  perform set_config('request.jwt.claim.role','service_role',true);
  insert into public.flight_logs(id,start_time,financial_capture_suppressed)
    values (flight_id,'2026-12-17 10:00 Australia/Sydney',true);
  insert into public.manual_flight_invoice_reviews(flight_log_id,status,operation_token,quote)
    values(flight_id,'issuing',token,quote);

  begin
    perform public.project_manual_flight_invoice(flight_id,gen_random_uuid(),invoice_id,'BFC-test','AUTHORISED',10000,'invoiced',quote,tenant);
    raise exception 'Unexpected approval by another operation';
  exception when others then
    if sqlerrm not like 'This review changed.%' then raise; end if;
  end;
  if exists(select 1 from public.flight_logs where id=flight_id and xero_invoice_id is not null) then
    raise exception 'A failed projection linked an invoice.';
  end if;

  select * into saved from public.project_manual_flight_invoice(flight_id,token,invoice_id,'BFC-test','AUTHORISED',10000,'invoiced',quote,tenant);
  if saved.xero_invoice_id is distinct from invoice_id
    or not exists(select 1 from public.flight_logs where id=flight_id and xero_invoice_id=invoice_id
      and payment_status='pending' and financial_capture_suppressed and payment_type is null and calculated_cost is null) then
    raise exception 'Approve and project the verified invoice without retroactive charge capture.';
  end if;

  begin
    update public.flight_logs set xero_payment_id=gen_random_uuid() where id=flight_id;
    raise exception 'Unexpected direct payment binding';
  exception when others then
    if sqlerrm not like 'An invoice action is in progress.%' and sqlerrm not like '%violates check constraint%' then raise; end if;
  end;

  perform public.project_manual_flight_invoice(flight_id,token,invoice_id,'BFC-test','PAID',0,'invoiced',quote,tenant);
  if not exists(select 1 from public.flight_logs where id=flight_id and payment_status='paid') then
    raise exception 'Show only the confirmed Xero settlement status.';
  end if;
end $$;

\ir ../../supabase/migrations/20261218054327_allow_payg_flight_credit.sql

do $$
declare
  flight_id constant uuid := 'f1000000-0000-4000-8000-000000000002';
  actor constant uuid := '00000000-0000-4000-8000-000000000021';
  token uuid := gen_random_uuid();
  ordinary_quote constant jsonb := '{"mode":"payg","totalCents":34500}';
  excluded_payer jsonb;
begin
  insert into public.flight_logs(id,start_time) values(flight_id, '2026-12-17 10:00 Australia/Sydney');
  insert into public.manual_flight_invoice_reviews(flight_log_id,status,quote,xero_invoice_id,xero_amount_due_cents)
  values(flight_id,'invoiced',ordinary_quote,'xero-payg-invoice',34500);

  perform public.claim_manual_flight_invoice_review(flight_id,actor,token,'credit');
  if not exists (select from public.manual_flight_invoice_reviews
    where flight_log_id=flight_id and operation_token=token and quote=ordinary_quote and xero_amount_due_cents=34500) then
    raise exception 'PAYG credit approval failed or rewrote the original invoice.';
  end if;

  for excluded_payer in select value from jsonb_array_elements('[
    {"visitorReference":"Shared visitor"},
    {"alternatePayer":true},
    {"adjustments":[{"id":"another-document"}]},
    {"overpaymentOperation":{"id":"pending-correction"}},
    {"replacement":{"stage":"voiding"}},
    {"mode":"other"}
  ]'::jsonb) loop
    update public.manual_flight_invoice_reviews set operation_token=null,operation_started_at=null,
      quote=ordinary_quote || excluded_payer where flight_log_id=flight_id;
    begin
      perform public.claim_manual_flight_invoice_review(flight_id,actor,gen_random_uuid(),'credit');
      raise exception 'An excluded invoice accepted account credit.';
    exception when raise_exception then
      if sqlerrm not like 'Review the flight invoice in Xero%' then raise; end if;
    end;
  end loop;
end $$;

\ir ../../supabase/migrations/20261221021438_allow_named_contact_flight_invoice_credit.sql

do $$
declare
  flight_id constant uuid := 'f1000000-0000-4000-8000-000000000003';
  actor constant uuid := '00000000-0000-4000-8000-000000000021';
  token uuid := gen_random_uuid();
  named_quote constant jsonb := '{"mode":"payg","alternatePayer":true,"contactId":"f4000000-0000-4000-8000-000000000003"}';
  blocked jsonb;
begin
  insert into public.flight_logs(id,start_time) values (flight_id, '2026-12-17 10:00 Australia/Sydney');
  insert into public.manual_flight_invoice_reviews(flight_log_id,status,quote,xero_invoice_id,xero_amount_due_cents)
  values (flight_id,'invoiced',named_quote,'xero-named-payer-invoice',34500);

  for blocked in select value from jsonb_array_elements('[
    {"contactId":null},
    {"visitorReference":"Shared visitor"},
    {"adjustments":[{"id":"another-document"}]},
    {"overpaymentOperation":{"id":"pending-correction"}},
    {"replacement":{"stage":"voiding"}},
    {"mode":"other"}
  ]'::jsonb) loop
    update public.manual_flight_invoice_reviews set quote=named_quote || blocked where flight_log_id=flight_id;
    begin
      perform public.claim_manual_flight_invoice_review(flight_id,actor,gen_random_uuid(),'credit');
      raise exception 'An ineligible named invoice accepted account credit.';
    exception when raise_exception then
      if sqlerrm not like 'Review the flight invoice in Xero%' then raise; end if;
    end;
  end loop;

  update public.manual_flight_invoice_reviews set quote=named_quote where flight_log_id=flight_id;
  if (select claimed.operation_token from public.claim_manual_flight_invoice_review(flight_id,actor,token,'credit') claimed)
      is distinct from token then
    raise exception 'The approved invoice for the named contact must support the same credit lock.';
  end if;
end $$;

\ir ../../supabase/migrations/20261221032653_allow_private_instruction_invoice_credit.sql

do $$
declare
  flight_id constant uuid := 'f1000000-0000-4000-8000-000000000004';
  actor constant uuid := '00000000-0000-4000-8000-000000000021';
  private_asset constant uuid := '00000000-0000-4000-8000-000000000001';
  instruction_quote constant jsonb := jsonb_build_object(
    'mode','other','rateName','GA Instruction','basis',jsonb_build_array(null,null,private_asset),'creditCapCents',null
  );
  token uuid := gen_random_uuid();
  blocked jsonb;
begin
  insert into public.flight_logs(id,start_time,aircraft_id) values (flight_id,'2026-12-18 11:00 Australia/Sydney',private_asset);
  insert into public.manual_flight_invoice_reviews(flight_log_id,status,quote,xero_invoice_id,xero_amount_due_cents)
  values (flight_id,'invoiced',instruction_quote,'xero-private-instruction-invoice',19500);

  for blocked in select value from jsonb_array_elements('[
    {"rateName":"Maintenance"},
    {"basis":[null,null,"f1000000-0000-4000-8000-000000000099"]},
    {"basis":null},
    {"creditCapCents":0},
    {"visitorReference":"Shared visitor"},
    {"replacedInvoices":[{"id":"original-invoice"}]},
    {"adjustments":[{"id":"credit-note"}]}
  ]'::jsonb) loop
    update public.manual_flight_invoice_reviews set quote=instruction_quote || blocked where flight_log_id=flight_id;
    begin
      perform public.claim_manual_flight_invoice_review(flight_id,actor,gen_random_uuid(),'credit');
      raise exception 'An ineligible instruction invoice accepted account credit.';
    exception when raise_exception then
      if sqlerrm not like 'Review the flight invoice in Xero%' then raise; end if;
    end;
  end loop;

  update public.manual_flight_invoice_reviews set quote=instruction_quote where flight_log_id=flight_id;
  if (select claimed.operation_token from public.claim_manual_flight_invoice_review(flight_id,actor,token,'credit') claimed)
      is distinct from token then
    raise exception 'The private instruction invoice must support the same credit lock.';
  end if;
end $$;

\ir ../../supabase/migrations/20261218012100_guard_flight_overpayment_corrections.sql
\ir ../../supabase/migrations/20261221035637_guard_staged_flight_invoice_edits.sql

do $$
declare
  flight_id constant uuid := 'f1000000-0000-4000-8000-000000000005';
  actor constant uuid := '00000000-0000-4000-8000-000000000021';
  flight public.flight_logs;
  token uuid := gen_random_uuid();
begin
  insert into public.flight_logs(id,start_time,flight_duration) values (flight_id, '2026-12-18 11:00 Australia/Sydney', 1) returning * into flight;
  insert into public.manual_flight_invoice_reviews(flight_log_id,status,quote,xero_invoice_id,xero_amount_due_cents)
  values (flight_id,'correction_required','{"mode":"payg","invoiceEdit":{"phase":"awaiting_approval"}}','xero-in-place-edit-invoice',19500);

  begin
    update public.flight_logs set flight_duration = 2 where id=flight_id;
    raise exception 'An in-progress invoice edit allowed a flight price change.';
  exception when raise_exception then
    if sqlerrm not like 'An invoice action is in progress%' then raise; end if;
  end;
  begin
    perform public.claim_manual_flight_invoice_review(flight_id,actor,gen_random_uuid(),'refresh');
    raise exception 'An in-progress invoice edit allowed another invoice action.';
  exception when raise_exception then
    if sqlerrm not like 'Complete the existing invoice edit%' then raise; end if;
  end;
  if (select claimed.operation_token from public.claim_manual_flight_invoice_review(flight_id,actor,token,
    'edit-in-place',jsonb_build_object('basis',private.manual_flight_invoice_basis(flight))) claimed) is distinct from token then
    raise exception 'A matching staged invoice edit did not acquire the invoice lock.';
  end if;
end $$;
