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
