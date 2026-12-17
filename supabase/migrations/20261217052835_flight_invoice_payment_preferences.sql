alter table public.flight_logs add column invoice_delivery_preference text
  check (invoice_delivery_preference in ('xero_email','stripe_link'));
alter table public.manual_flight_invoice_reviews add column delivery jsonb;

-- Keep the original capture status. Only a verified Xero invoice link may
-- project payment status onto an operational log that has no captured charge.
alter table public.flight_logs drop constraint flight_logs_suppressed_financial_fields_check;
alter table public.flight_logs add constraint flight_logs_suppressed_financial_fields_check check (
  not financial_capture_suppressed or (
    flight_type_id is null and payment_type is null and total_cost is null and calculated_cost is null
    and stripe_checkout_session_id is null and stripe_payment_intent_id is null and stripe_payment_status is null
    and xero_payment_id is null and xero_sync_status is null
    and ((xero_invoice_id is null and payment_status is null) or
         (xero_invoice_id is not null and xero_origin_verified is true and xero_tenant_id is not null and payment_status in ('pending','paid')))
  )
);

create function public.project_manual_flight_invoice(
  p_flight_id uuid, p_token uuid, p_invoice_id text, p_number text, p_invoice_status text,
  p_due_cents integer, p_status text, p_quote jsonb, p_tenant_id text
) returns public.manual_flight_invoice_reviews
language plpgsql security invoker set search_path = '' as $$
declare review public.manual_flight_invoice_reviews;
begin
  perform 1 from public.flight_logs where id=p_flight_id for update;
  if not found then raise exception 'Flight log was not found.'; end if;

  update public.manual_flight_invoice_reviews
    set status=p_status, quote=p_quote, xero_invoice_id=p_invoice_id, xero_invoice_number=p_number,
      xero_invoice_status=p_invoice_status, xero_amount_due_cents=p_due_cents, last_error=null, updated_at=now()
    where flight_log_id=p_flight_id and operation_token=p_token
      and p_quote->>'tenantId'=p_tenant_id and p_due_cents>=0
    returning * into review;
  if not found then raise exception 'This review changed. Refresh and confirm the Xero outcome.'; end if;

  update public.flight_logs
    set xero_invoice_id=p_invoice_id, xero_invoice_number=p_number, xero_invoice_status=p_invoice_status,
      xero_invoice_synced_at=now(), xero_tenant_id=p_tenant_id, xero_origin_verified=true,
      payment_status=case when p_due_cents=0 and p_status='invoiced' then 'paid' else 'pending' end
    where id=p_flight_id;
  return review;
end $$;
revoke all on function public.project_manual_flight_invoice(uuid,uuid,text,text,text,integer,text,jsonb,text) from public, anon, authenticated;
grant execute on function public.project_manual_flight_invoice(uuid,uuid,text,text,text,integer,text,jsonb,text) to service_role;

insert into private.function_permission_manifest
  (signature,function_name,classification,allowed_roles,security_definer,fixed_search_path,rationale,reviewed_at)
values (
 'public.project_manual_flight_invoice(p_flight_id uuid, p_token uuid, p_invoice_id text, p_number text, p_invoice_status text, p_due_cents integer, p_status text, p_quote jsonb, p_tenant_id text)',
 'project_manual_flight_invoice','service_worker',array['service_role'],false,true,
 'Project verified invoices into flight logs and their locked approvals in one transaction.',current_date
);
select private.assert_function_permission_manifest();
