-- Keep the exact flight basis for approvals and use the charge basis to decide
-- whether an edit to an existing flight needs financial review.
create function private.manual_flight_invoice_charge_basis(f public.flight_logs) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_agg(case fields.position
    -- The logged date selects the pricing and levy schedule.
    when 5 then to_jsonb((f.start_time at time zone 'Australia/Sydney')::date)
    -- The wall-clock end and absolute readings do not determine billable time.
    when 6 then 'null'::jsonb
    when 7 then to_jsonb(f.end_tach - f.start_tach)
    when 8 then 'null'::jsonb
    else fields.value
  end order by fields.position) || jsonb_build_array(f.invoice_rate_type_id)
  from jsonb_array_elements(private.manual_flight_invoice_basis(f)) with ordinality as fields(value, position)
$$;

-- Keep this field order in sync with manualFlightBookingBasis in the Edge Function.
create function private.manual_flight_invoice_booking_basis(b public.bookings) returns jsonb
language sql stable set search_path = '' as $$
  select case when b.id is null then 'null'::jsonb else
    jsonb_build_array(b.aircraft_id,b.instructor_id,b.external_instructor_name,b.supervising_instructor_id,
      extract(epoch from date_trunc('milliseconds', b.start_time)),extract(epoch from date_trunc('milliseconds', b.end_time)),
      b.student_id,b.is_guest_booking,b.guest_name,b.casual_contact_id,b.trial_flight_voucher_id,
      b.flight_type_id,b.payment_type,b.private_aircraft_registration,b.private_aircraft_type)
    end
$$;

revoke all on function private.manual_flight_invoice_charge_basis(public.flight_logs),
  private.manual_flight_invoice_booking_basis(public.bookings) from public, anon, authenticated, service_role;

create or replace function private.guard_manual_flight_invoice() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  review manual_flight_invoice_reviews;
  old_basis jsonb;
  new_basis jsonb;
  updated_quote jsonb;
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
  old_basis := private.manual_flight_invoice_basis(old);
  new_basis := private.manual_flight_invoice_basis(new);
  if new_basis is distinct from old_basis or new.invoice_rate_type_id is distinct from old.invoice_rate_type_id then
    if review.status='issuing' or review.operation_token is not null or review.quote ? 'overpaymentOperation' or review.quote ? 'invoiceEdit' then
      raise exception 'An invoice action is in progress. Check Xero from Flight invoice approvals before editing its charge.';
    elsif private.manual_flight_invoice_charge_basis(new) = private.manual_flight_invoice_charge_basis(old) then
      -- Advance only snapshots that still represent the previous log. A separate
      -- unresolved correction must not be erased by an administrative edit.
      updated_quote := review.quote;
      if updated_quote->'basis' = old_basis then
        updated_quote := jsonb_set(updated_quote, '{basis}', new_basis);
      end if;
      if updated_quote #> '{chargeCorrection,quote,basis}' = old_basis then
        updated_quote := jsonb_set(updated_quote, '{chargeCorrection,quote,basis}', new_basis);
      end if;
      if updated_quote is distinct from review.quote then
        update manual_flight_invoice_reviews set quote=updated_quote,updated_at=now() where flight_log_id=old.id;
      end if;
    elsif review.status in ('invoiced','correction_required') then
      update manual_flight_invoice_reviews set status='correction_required',updated_at=now() where flight_log_id=old.id;
      insert into manual_flight_invoice_events(flight_log_id,action,actor_id,details)
      values(old.id,'flight_charge_changed',auth.uid(),
        jsonb_build_object('before',old_basis,'after',new_basis,
          'beforeSuggestedRate',old.invoice_rate_type_id,'afterSuggestedRate',new.invoice_rate_type_id));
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

create function private.guard_manual_flight_invoice_booking_change() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  old_basis jsonb := private.manual_flight_invoice_booking_basis(old);
  new_basis jsonb := private.manual_flight_invoice_booking_basis(new);
  linked_flight_id uuid;
  review manual_flight_invoice_reviews;
begin
  if old_basis = new_basis then return new; end if;

  -- Serialize against claims. Do not wait on a flight update while holding the
  -- booking row, since flight logging can also update the booking.
  for linked_flight_id in
    select f.id from flight_logs f where f.booking_id=old.id order by f.id for update nowait
  loop
    select * into review from manual_flight_invoice_reviews where flight_log_id=linked_flight_id for update nowait;
    if not found then continue; end if;
    if review.status='issuing' or review.operation_token is not null or
       review.quote ? 'overpaymentOperation' or review.quote ? 'invoiceEdit' or review.quote ? 'replacement' then
      raise exception 'An invoice action is in progress. Check Flight invoice approvals before editing the booking.';
    end if;
    update manual_flight_invoice_reviews
      set status='correction_required',
          quote=case when quote is null then null else quote || '{"bookingChangeRequiresReview":true}'::jsonb end,
          updated_at=now()
      where flight_log_id=linked_flight_id;
    insert into manual_flight_invoice_events(flight_log_id,action,actor_id,details)
      values(linked_flight_id,'booking_charge_changed',auth.uid(),
        jsonb_build_object('bookingId',old.id,'before',old_basis,'after',new_basis));
  end loop;
  return new;
exception when lock_not_available then
  raise exception 'The linked flight or invoice is being saved. Retry the booking edit.';
end
$$;

revoke all on function private.guard_manual_flight_invoice_booking_change() from public, anon, authenticated, service_role;

create trigger guard_manual_flight_invoice_booking_change
after update of aircraft_id,instructor_id,external_instructor_name,supervising_instructor_id,start_time,end_time,
  student_id,is_guest_booking,guest_name,casual_contact_id,trial_flight_voucher_id,flight_type_id,payment_type,
  private_aircraft_registration,private_aircraft_type on public.bookings
for each row execute function private.guard_manual_flight_invoice_booking_change();

-- Verify the booking snapshot again after locking the flight. Older Edge
-- deployments and previously saved corrections can still use their flight basis.
do $$
declare
  claim text := pg_get_functiondef('public.claim_manual_flight_invoice_review(uuid,uuid,uuid,text,jsonb,text)'::regprocedure);
  anchor constant text := 'select * into review from manual_flight_invoice_reviews where flight_log_id=p_flight_id for update;';
begin
  if strpos(claim, anchor) = 0 then raise exception 'Review the invoice claim locks before changing the booking check.'; end if;
  execute replace(claim, anchor, anchor || $check$
    if p_quote ? 'bookingBasis' and p_quote->'bookingBasis' is distinct from coalesce(
      (select private.manual_flight_invoice_booking_basis(b) from bookings b where b.id=flight.booking_id),
      'null'::jsonb
    ) then
      raise exception 'The linked booking changed after the preview. Review the flight charge again.';
    end if;
    if p_action='edit-in-place' and review.quote->>'bookingChangeRequiresReview'='true' then
      raise exception 'Review the charge against the updated booking before editing the invoice.';
    end if;
  $check$);
end $$;

select private.assert_function_permission_manifest();
