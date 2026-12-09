alter table public.flight_logs
  add column has_shared_charge boolean not null default false,
  add column shared_charge_request jsonb check (shared_charge_request is null);

create table public.flight_charge_shares (
  id uuid primary key default gen_random_uuid(),
  -- The flight insert trigger writes both shares in the same transaction as the log.
  flight_log_id uuid not null references public.flight_logs(id) on delete cascade deferrable initially deferred,
  payer_id uuid not null references public.users(id),
  payer_order smallint not null check (payer_order in (1, 2)),
  amount_cents bigint not null check (amount_cents > 0),
  created_at timestamptz not null default now(),
  xero_contact_id text,
  xero_tenant_id text,
  xero_invoice_id text unique,
  xero_invoice_number text,
  xero_invoice_status text,
  amount_due_cents bigint check (amount_due_cents between 0 and amount_cents),
  invoiced_by uuid references public.users(id),
  credit_review_required boolean not null default false,
  credit_allocations jsonb not null default '[]',
  operation_token uuid,
  operation_started_at timestamptz,
  unique (flight_log_id, payer_order),
  unique (flight_log_id, payer_id)
);
create index flight_charge_shares_payer_idx on public.flight_charge_shares (payer_id);

alter table public.flight_charge_shares enable row level security;
revoke all on public.flight_charge_shares from public, anon, authenticated;
grant select (id, flight_log_id, payer_id, payer_order, amount_cents, created_at, xero_invoice_number,
  xero_invoice_status, amount_due_cents, credit_review_required)
  on public.flight_charge_shares to authenticated;
grant all on public.flight_charge_shares to service_role;

create policy "Payers and verified admins can read shared flight charges"
  on public.flight_charge_shares for select to authenticated
  using (payer_id = (select auth.uid()) or
    ((select auth.jwt()->>'aal') = 'aal2' and (select public.current_user_is_admin())));

create function private.guard_shared_flight_charge() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  request jsonb;
  second_payer uuid;
  second_cents bigint;
  gross_cents bigint;
  rate public.aircraft_rates;
  charge numeric;
begin
  if tg_op = 'DELETE' then
    if old.has_shared_charge then
      perform id from flight_charge_shares where flight_log_id = old.id for update;
      if exists (select 1 from flight_charge_shares where flight_log_id = old.id
        and (xero_contact_id is not null or operation_started_at > now() - interval '5 minutes')) then
        raise exception 'This flight has shared Xero billing. Reconcile both shares before removing the flight log.';
      end if;
      update training_records set flight_log_id = null,
        booking_id = coalesce(old.booking_id, booking_id) where flight_log_id = old.id;
      update bookings set flight_logged = false where id = old.booking_id;
    end if;
    return old;
  end if;

  if tg_op = 'UPDATE' then
    if new.shared_charge_request is not null or new.has_shared_charge is distinct from old.has_shared_charge then
      raise exception 'Add both payers when logging the flight.';
    end if;
    if not old.has_shared_charge then return new; end if;
    if row(new.student_id, new.instructor_id, new.aircraft_id, new.booking_id, new.flight_type_id,
           new.start_time, new.end_time, new.flight_duration, new.dual_time, new.solo_time,
           new.passengers, new.calculated_cost, new.total_cost, new.financial_capture_suppressed,
           new.payment_type, new.flight_billing_choice, new.declared_topup, new.charge_split,
           new.is_test_mode, new.stripe_mode, new.private_aircraft_registration, new.private_aircraft_type)
      is distinct from
       row(old.student_id, old.instructor_id, old.aircraft_id, old.booking_id, old.flight_type_id,
           old.start_time, old.end_time, old.flight_duration, old.dual_time, old.solo_time,
           old.passengers, old.calculated_cost, old.total_cost, old.financial_capture_suppressed,
           old.payment_type, old.flight_billing_choice, old.declared_topup, old.charge_split,
           old.is_test_mode, old.stripe_mode, old.private_aircraft_registration, old.private_aircraft_type) then
      raise exception 'The saved shared charge locks pricing and flight details that affect billing.';
    end if;
    if new.xero_invoice_id is not null or new.xero_payment_id is not null or new.stripe_checkout_session_id is not null then
      raise exception 'Use the individual payer shares to invoice or collect payment.';
    end if;
    new.payment_status := case when (
      select count(*) from flight_charge_shares where flight_log_id = old.id
        and amount_due_cents = 0 and xero_invoice_status = 'PAID'
    ) = 2 then 'paid' else 'pending' end;
    return new;
  end if;

  request := new.shared_charge_request;
  if request is null then
    if new.has_shared_charge then raise exception 'Provide both flight payers.'; end if;
    return new;
  end if;
  if auth.jwt()->>'aal' is distinct from 'aal2'
    or not public.current_user_has_staff_role()
    or not exists (select 1 from users where id = auth.uid() and is_active)
    or new.created_by is distinct from auth.uid() then
    raise exception 'A verified instructor or administrator must enter the shared charge.';
  end if;
  if new.financial_capture_suppressed or new.is_test_mode is true
    or new.charge_split is not null or new.flight_billing_choice is not null or new.declared_topup is not null
    or new.xero_invoice_id is not null or new.xero_payment_id is not null
    or new.stripe_checkout_session_id is not null or new.payment_type is not null
    or coalesce(new.flight_duration, 0) <= 0
    or exists (select 1 from bookings where id = new.booking_id
      and (is_guest_booking or trial_flight_voucher_id is not null or student_id is distinct from new.student_id))
    or not exists (select 1 from flight_types where id = new.flight_type_id and active
      and name !~* '\m(tif|trial|voucher)\M')
    or exists (select 1 from trial_flight_voucher_products where flight_type_id = new.flight_type_id) then
    raise exception 'Shared charges require an ordinary billable member flight.';
  end if;

  second_payer := (request->>'payerId')::uuid;
  second_cents := (request->>'amountCents')::bigint;
  if second_payer is null or second_payer = new.student_id or (
    select count(*) from users where id in (new.student_id, second_payer)
      and is_active and coalesce(portal_access_scope, 'full') = 'full'
  ) <> 2 then
    raise exception 'Choose two different active portal members.';
  end if;
  select * into rate from aircraft_rates where aircraft_id = new.aircraft_id and flight_type_id = new.flight_type_id;
  if not found or rate.charge_type in ('free', 'not_used') then
    raise exception 'Select a billable aircraft rate before sharing the charge.';
  end if;
  charge := case
    when rate.charge_type = 'flat' then case when new.instructor_id is null then rate.solo_rate else rate.dual_rate end
    when rate.charge_type = 'per_pax' then
      (case when new.instructor_id is null then rate.solo_rate else rate.dual_rate end) * greatest(1, coalesce(new.passengers, 1))
    when abs(coalesce(new.dual_time, 0) + coalesce(new.solo_time, 0) - new.flight_duration) <= 0.051 then
      rate.dual_rate * coalesce(new.dual_time, 0) + rate.solo_rate * coalesce(new.solo_time, 0)
    else (case when new.instructor_id is null then rate.solo_rate else rate.dual_rate end) * new.flight_duration
  end;
  charge := charge + coalesce(rate.flat_surcharge, 0) + new.aircraft_levy_amount +
    case when extract(isodow from new.start_time at time zone 'Australia/Sydney') in (6, 7)
      then coalesce(rate.weekend_surcharge, 0) else 0 end;
  gross_cents := round((case when new.private_aircraft_registration is not null then new.calculated_cost else charge end) * 100);
  if gross_cents is null or gross_cents is distinct from (request->>'totalCents')::bigint then
    raise exception 'The aircraft price has changed. Reload Log Flight and check the split.';
  end if;
  if second_cents is null or second_cents <= 0 or second_cents >= gross_cents then
    raise exception 'Each payer must have a positive share of the flight charge.';
  end if;

  insert into flight_charge_shares (flight_log_id, payer_id, payer_order, amount_cents)
    values (new.id, new.student_id, 1, gross_cents - second_cents), (new.id, second_payer, 2, second_cents);

  new.has_shared_charge := true;
  new.shared_charge_request := null;
  new.calculated_cost := gross_cents / 100.0;
  new.total_cost := new.calculated_cost;
  new.payment_status := 'pending';
  new.xero_sync_status := null;
  return new;
end;
$$;
revoke all on function private.guard_shared_flight_charge() from public, anon, authenticated;
create trigger ac_guard_shared_flight_charge before insert or update or delete on public.flight_logs
  for each row execute function private.guard_shared_flight_charge();

drop trigger queue_xero_flight_invoice_sync_trigger on public.flight_logs;
create trigger queue_xero_flight_invoice_sync_trigger before insert or update on public.flight_logs
  for each row when (not new.has_shared_charge) execute function public.queue_xero_flight_invoice_sync();
drop trigger queue_scoped_flight_billing on public.flight_logs;
create trigger queue_scoped_flight_billing after insert or update on public.flight_logs
  for each row when (not new.has_shared_charge) execute function private.queue_scoped_flight_billing();

create function private.guard_shared_flight_receipts() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.flight_log_id is not null and exists (
    select 1 from flight_logs where id = new.flight_log_id and has_shared_charge
  ) then
    raise exception 'Record payments against the individual shared-flight invoice.';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_shared_flight_receipts() from public, anon, authenticated;
create trigger aab_guard_shared_flight_receipts before insert or update on public.account_transactions
  for each row execute function private.guard_shared_flight_receipts();

create function private.update_shared_flight_payment_status() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  -- Serialize recomputation on the parent when the two invoices settle concurrently.
  update flight_logs set payment_status = payment_status where id = new.flight_log_id;
  return new;
end;
$$;
revoke all on function private.update_shared_flight_payment_status() from public, anon, authenticated;
create trigger update_shared_flight_payment_status after update of amount_due_cents, xero_invoice_status
  on public.flight_charge_shares for each row
  when (new.amount_due_cents is distinct from old.amount_due_cents or new.xero_invoice_status is distinct from old.xero_invoice_status)
  execute function private.update_shared_flight_payment_status();
