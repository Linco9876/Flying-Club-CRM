-- Allow credit on an invoice issued to an individually approved Xero contact.
create or replace function public.claim_manual_flight_invoice_review(
  p_flight_id uuid, p_actor uuid, p_token uuid, p_action text, p_quote jsonb default null,
  p_reason text default null
) returns public.manual_flight_invoice_reviews
language plpgsql security definer set search_path = public, pg_temp as $$
declare flight flight_logs; review manual_flight_invoice_reviews;
begin
  if p_actor is null or p_token is null or not exists (
    select 1 from users u where u.id=p_actor and u.is_active and
      (u.role='admin' or exists (select 1 from user_roles r where r.user_id=u.id and r.role='admin'))
  ) then raise exception 'An active administrator is required.'; end if;
  select * into flight from flight_logs where id=p_flight_id for update;
  if not found or flight.start_time is null or flight.is_test_mode is true or flight.stripe_mode='test' or flight.has_shared_charge then
    raise exception 'This flight is outside the standard invoice approval workflow.';
  end if;
  select * into review from manual_flight_invoice_reviews where flight_log_id=p_flight_id for update;
  if flight.start_time < '2026-12-01 00:00 Australia/Sydney'::timestamptz
      and (review.flight_log_id is null or p_action in ('approve','exclude')) then
    raise exception 'This flight is outside the standard invoice approval workflow.';
  end if;
  if review.operation_token is not null and review.operation_started_at > now()-interval '5 minutes' then
    raise exception 'Another invoice action is running. Refresh and try again.';
  end if;
  if p_action in ('approve','exclude') then
    if review.xero_invoice_id is not null or review.status='issuing' or flight.xero_invoice_id is not null then
      raise exception 'This flight already has an approved charge or invoice. Review the existing entry.';
    end if;
    if p_action='approve' then
      if p_quote->'basis' is distinct from private.manual_flight_invoice_basis(flight) then
        raise exception 'The flight changed after the preview. Review the updated amount.';
      end if;
      if flight.stripe_payment_intent_id is not null or flight.xero_payment_id is not null
         or flight.stripe_checkout_session_id is not null or flight.payment_status in ('paid','free')
         or (flight.charge_split_status is not null and flight.charge_split_status <> 'approved')
         or exists (select 1 from bookings b where b.id=flight.booking_id and b.trial_flight_voucher_id is not null)
         or exists (select 1 from account_transactions t where t.flight_log_id=flight.id and t.verified_status is distinct from 'rejected') then
        raise exception 'This flight already has a payment, voucher or separate split. Reconcile it before invoicing.';
      end if;
      insert into manual_flight_invoice_reviews(flight_log_id,status,quote,approved_by,approved_at,operation_token,operation_started_at)
      values(p_flight_id,'issuing',p_quote,p_actor,now(),p_token,now())
      on conflict (flight_log_id) do update set status='issuing',quote=excluded.quote,approved_by=p_actor,approved_at=now(),
        operation_token=p_token,operation_started_at=now(),last_error=null,review_reason=null,updated_at=now();
      insert into manual_flight_invoice_events(flight_log_id,action,actor_id,details)
      values(p_flight_id,'charge_approved',p_actor,p_quote);
    else
      if length(trim(coalesce(p_reason,''))) not between 5 and 500 then
        raise exception 'Record why this flight does not need an invoice.';
      end if;
      insert into manual_flight_invoice_reviews(flight_log_id,status,review_reason)
      values(p_flight_id,'excluded',trim(p_reason))
      on conflict (flight_log_id) do update set status='excluded',review_reason=trim(p_reason),updated_at=now();
      insert into manual_flight_invoice_events(flight_log_id,action,actor_id,details)
      values(p_flight_id,'no_invoice',p_actor,jsonb_build_object('reason',trim(p_reason)));
    end if;
  else
    if review.flight_log_id is null or review.status='excluded' then raise exception 'Approve the invoice first.'; end if;
    if p_action='retry' and review.status<>'issuing' then raise exception 'Only a previously approved invoice can be retried.'; end if;
    if p_action='resolve' and (review.status<>'correction_required' or
      p_quote->'basis' is distinct from private.manual_flight_invoice_basis(flight)) then
      raise exception 'The flight changed after the correction preview. Review the revised amount.';
    end if;
    if p_action='credit' and (
      review.status<>'invoiced' or review.xero_invoice_id is null or review.credit_review_required
      or coalesce(review.quote->>'mode','') not in ('prepaid','payg')
      or coalesce(review.quote->>'visitorReference','') <> ''
      or (coalesce(review.quote->'alternatePayer','false'::jsonb) <> 'false'::jsonb and (
        review.quote->'alternatePayer' is distinct from 'true'::jsonb
        or coalesce(review.quote->>'contactId','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      ))
      or review.quote ? 'replacement' or review.quote ? 'overpaymentOperation'
      or coalesce(jsonb_array_length(review.quote->'adjustments'),0)>0
    ) then
      raise exception 'Review the flight invoice in Xero before applying further credit.';
    end if;
    if p_action not in ('retry','refresh','credit','confirm-credit','resolve') then raise exception 'Invalid invoice action.'; end if;
    update manual_flight_invoice_reviews set operation_token=p_token,operation_started_at=now(),updated_at=now()
    where flight_log_id=p_flight_id;
  end if;
  select * into review from manual_flight_invoice_reviews where flight_log_id=p_flight_id;
  return review;
end
$$;
revoke all on function public.claim_manual_flight_invoice_review(uuid,uuid,uuid,text,jsonb,text) from public, anon, authenticated;
grant execute on function public.claim_manual_flight_invoice_review(uuid,uuid,uuid,text,jsonb,text) to service_role;

select private.assert_function_permission_manifest();
