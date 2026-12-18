-- Keep reviewed flight characteristics fixed while an approved Xero allocation change can resume.
create or replace function private.guard_manual_flight_invoice() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare review manual_flight_invoice_reviews;
begin
  select * into review from manual_flight_invoice_reviews where flight_log_id=old.id for update;
  if not found then
    if tg_op='DELETE' then return old; end if;
    if old.start_time >= '2026-12-01 00:00 Australia/Sydney'::timestamptz and not old.has_shared_charge
       and new.xero_invoice_id is not null and new.xero_invoice_id is distinct from old.xero_invoice_id then
      raise exception 'Approve the flight charge before linking an invoice.';
    end if;
    return new;
  end if;
  if tg_op='DELETE' then
    raise exception 'This flight has an invoice review. Keep the log and resolve the review in Flight invoice approvals.';
  end if;
  if new.xero_invoice_id is distinct from old.xero_invoice_id and
     (review.xero_invoice_id is null or new.xero_invoice_id::text is distinct from review.xero_invoice_id) then
    raise exception 'Manage the approved invoice link in Flight invoice approvals.';
  end if;
  if new.start_time is null or new.is_test_mode is true or new.stripe_mode='test' or new.has_shared_charge then
    raise exception 'Keep this reviewed flight in the normal invoice workflow.';
  end if;
  if review.xero_invoice_id is not null then
    if auth.role() is distinct from 'service_role' then
      new.payment_status:=old.payment_status;
      new.xero_invoice_number:=old.xero_invoice_number;
      new.xero_invoice_status:=old.xero_invoice_status;
    elsif review.status='invoiced' then
      -- Legacy split billing derives payment status from local receipts. For a
      -- reviewed invoice the verified Xero balance is the settlement source.
      new.payment_status:=case when review.xero_amount_due_cents=0 then 'paid' else 'pending' end;
    elsif review.status='correction_required' then
      new.payment_status:=old.payment_status;
    end if;
  end if;
  if private.manual_flight_invoice_basis(new) is distinct from private.manual_flight_invoice_basis(old) then
    if review.status='issuing' or review.operation_token is not null or review.quote ? 'overpaymentOperation' then
      raise exception 'An invoice action is in progress. Check Xero from Flight invoice approvals before editing its charge.';
    elsif review.status in ('invoiced','correction_required') then
      update manual_flight_invoice_reviews set status='correction_required',updated_at=now() where flight_log_id=old.id;
      insert into manual_flight_invoice_events(flight_log_id,action,actor_id,details)
      values(old.id,'flight_charge_changed',auth.uid(),
        jsonb_build_object('before',private.manual_flight_invoice_basis(old),'after',private.manual_flight_invoice_basis(new)));
      -- The displayed payment state still comes from the original Xero invoice.
      new.payment_status:=old.payment_status;
    elsif review.status='excluded' then
      update manual_flight_invoice_reviews set status='correction_required',updated_at=now() where flight_log_id=old.id;
      insert into manual_flight_invoice_events(flight_log_id,action,actor_id,details)
      values(old.id,'excluded_flight_changed',auth.uid(),jsonb_build_object('previousReason',review.review_reason));
    end if;
  end if;
  return new;
end
$$;

create index manual_flight_invoice_active_credit_correction_idx
  on public.manual_flight_invoice_reviews ((quote->'overpaymentOperation'->>'contactId'))
  where status='correction_required';
