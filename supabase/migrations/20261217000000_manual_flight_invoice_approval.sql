-- The queue starts with the actual Bendigo flight date. Merely listing a flight
-- never creates a Xero object or captures money.
create table public.manual_flight_invoice_reviews (
  flight_log_id uuid primary key references public.flight_logs(id) on delete restrict,
  status text not null check (status in ('issuing', 'invoiced', 'correction_required', 'excluded')),
  quote jsonb,
  approved_by uuid,
  approved_at timestamptz,
  xero_invoice_id text unique,
  xero_invoice_number text,
  xero_invoice_status text,
  xero_amount_due_cents integer,
  credit_review_required boolean not null default false,
  operation_token uuid,
  operation_started_at timestamptz,
  last_error text,
  review_reason text,
  updated_at timestamptz not null default now()
);
create table public.manual_flight_invoice_adjustments (
  xero_document_id text primary key,
  flight_log_id uuid not null references public.manual_flight_invoice_reviews(flight_log_id) on delete restrict,
  document_kind text not null check (document_kind in ('credit_note','additional_invoice','replacement')),
  signed_amount_cents integer not null,
  created_at timestamptz not null default now()
);
create index manual_flight_invoice_adjustments_flight_idx on public.manual_flight_invoice_adjustments(flight_log_id);

create table public.manual_flight_invoice_events (
  id bigint generated always as identity primary key,
  flight_log_id uuid not null references public.manual_flight_invoice_reviews(flight_log_id) on delete restrict,
  action text not null,
  actor_id uuid,
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index manual_flight_invoice_events_flight_idx on public.manual_flight_invoice_events(flight_log_id);
alter table public.manual_flight_invoice_reviews enable row level security;
alter table public.manual_flight_invoice_events enable row level security;
alter table public.manual_flight_invoice_adjustments enable row level security;
revoke all on public.manual_flight_invoice_reviews, public.manual_flight_invoice_events, public.manual_flight_invoice_adjustments from public, anon, authenticated;
grant select, insert, update on public.manual_flight_invoice_reviews to service_role;
grant select, insert on public.manual_flight_invoice_events, public.manual_flight_invoice_adjustments to service_role;

-- Keep this ordered list in sync with flightInvoiceBasis in the edge function.
create function private.manual_flight_invoice_basis(f public.flight_logs) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_array(f.booking_id, f.student_id, f.aircraft_id, f.instructor_id,
    extract(epoch from date_trunc('milliseconds', f.start_time)), extract(epoch from date_trunc('milliseconds', f.end_time)),
    f.start_tach, f.end_tach, f.flight_duration, f.dual_time, f.solo_time,
    f.passengers, f.external_instructor_name, f.private_aircraft_registration, f.private_aircraft_type,
    f.payment_type, f.flight_type_id, f.calculated_cost, f.total_cost,
    f.aircraft_levy_amount, f.aircraft_levy_snapshot, f.has_shared_charge,
    f.charge_split_status, f.is_test_mode, f.stripe_mode, f.xero_payment_id, f.stripe_payment_intent_id,
    f.financial_capture_suppressed, f.charge_split, f.charge_split_gross)
$$;
revoke all on function private.manual_flight_invoice_basis(public.flight_logs) from public, anon, authenticated;

create function private.guard_manual_flight_invoice() returns trigger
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
    if review.status='issuing' or review.operation_token is not null then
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
revoke all on function private.guard_manual_flight_invoice() from public, anon, authenticated;
-- Run after the legacy billing preparation triggers.
create trigger zz_guard_manual_flight_invoice before update or delete on public.flight_logs
for each row execute function private.guard_manual_flight_invoice();

create function public.claim_manual_flight_invoice_review(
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
    if p_action='credit' and (review.status<>'invoiced' or review.credit_review_required or review.quote->>'mode'<>'prepaid'
      or coalesce(jsonb_array_length(review.quote->'adjustments'),0)>0) then
      raise exception 'Review the prepaid invoice in Xero before applying further credit.';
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

-- The old opt-in couples automatic invoices and prepaid allocations. During
-- this rollout, financial writes have to start with an individual approval.
create function private.keep_automatic_flight_billing_paused() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (new.flight_invoicing_enabled and not old.flight_invoicing_enabled)
     or (new.flight_prepaid_allocation_enabled and not old.flight_prepaid_allocation_enabled) then
    raise exception 'Use Flight invoice approvals for the manual rollout.';
  end if;
  return new;
end
$$;
revoke all on function private.keep_automatic_flight_billing_paused() from public, anon, authenticated;
create trigger keep_automatic_flight_billing_paused before update on public.financial_operation_controls
for each row execute function private.keep_automatic_flight_billing_paused();

insert into private.function_permission_manifest
  (signature,function_name,classification,allowed_roles,security_definer,fixed_search_path,rationale,reviewed_at)
values ('public.claim_manual_flight_invoice_review(p_flight_id uuid, p_actor uuid, p_token uuid, p_action text, p_quote jsonb, p_reason text)',
 'claim_manual_flight_invoice_review','service_worker',array['service_role'],true,true,
 'Lock and record one administrator-reviewed flight charge or payment action on the trusted edge path.',current_date);

select private.assert_function_permission_manifest();
