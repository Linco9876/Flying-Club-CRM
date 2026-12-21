-- A reviewed, unbilled log can move into the existing two-payer workflow.
do $$
declare
  shared text := pg_get_functiondef('private.guard_shared_flight_charge()'::regprocedure);
  levy text := pg_get_functiondef('private.snapshot_aircraft_levies()'::regprocedure);
  update_guard constant text := '    if new.shared_charge_request is not null or new.has_shared_charge is distinct from old.has_shared_charge then';
  levy_update constant text := $old$ if tg_op='UPDATE' then$old$;
begin
  if position(update_guard in shared) = 0 or position(levy_update in levy) = 0 then
    raise exception 'Review the existing shared charge and levy triggers before enabling conversion.';
  end if;

  -- Voucher bookings and voucher-named rates are already checked. The old
  -- product-to-rate field is absent from the current voucher schema.
  shared := replace(shared, 'or exists (select 1 from trial_flight_voucher_products where flight_type_id = new.flight_type_id) then', 'then');
  execute replace(shared, update_guard, $new$
    if not old.has_shared_charge and new.has_shared_charge and auth.role() = 'service_role'
      and new.shared_charge_request is null and (
        select count(*) = 2 and sum(amount_cents) = round(new.calculated_cost * 100)
          and bool_or(payer_order = 1 and payer_id = old.student_id)
        from public.flight_charge_shares where flight_log_id = old.id
      ) then
      return new;
    end if;
$new$ || update_guard);
  execute replace(levy, levy_update, levy_update || $new$
   -- The conversion has its own reviewed levy lines. The shared-charge
   -- trigger below verifies that both shares have been staged by the service.
   if not old.has_shared_charge and new.has_shared_charge and auth.role() = 'service_role' then
     return new;
   end if;$new$);
end $$;

create or replace function private.guard_shared_flight_receipts() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  -- Hold the parent through receipt creation so a conversion cannot race it.
  if new.flight_log_id is not null and (
    select has_shared_charge from public.flight_logs where id = new.flight_log_id for share
  ) then
    raise exception 'Record payments against the individual shared-flight invoice.';
  end if;
  return new;
end $$;

create function public.share_existing_flight_charge(
  p_flight_id uuid, p_actor uuid, p_second_payer uuid, p_second_cents bigint, p_quote jsonb
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  flight public.flight_logs;
  reviewed_total bigint := (p_quote->>'totalCents')::bigint;
  reviewed_levy bigint := (p_quote->>'levyCents')::bigint;
  rate_id uuid := (p_quote->>'rateId')::uuid;
  active_payers integer;
  levy_lines jsonb;
  levy_line_cents bigint;
begin
  if auth.role() is distinct from 'service_role' or not exists (
    select 1 from public.users actor where actor.id = p_actor and actor.is_active
      and (actor.role = 'admin' or exists (
        select 1 from public.user_roles r where r.user_id = actor.id and r.role = 'admin'
      ))
  ) then raise exception 'An active administrator is required.'; end if;

  select * into flight from public.flight_logs where id = p_flight_id for update;
  if not found or flight.start_time is null or flight.start_time < timestamptz '2026-12-01 00:00:00+11'
    or flight.has_shared_charge or flight.student_id is null or flight.is_test_mode is true
    or flight.stripe_mode = 'test' or flight.payment_status in ('paid', 'free')
    or flight.xero_invoice_id is not null or flight.xero_payment_id is not null
    or flight.stripe_checkout_session_id is not null or flight.stripe_payment_intent_id is not null
    or flight.flight_billing_choice is not null or flight.declared_topup is not null
    or flight.charge_split is not null or flight.charge_split_status is not null
    or exists (select 1 from public.bookings b where b.id = flight.booking_id and (
        b.is_guest_booking or b.trial_flight_voucher_id is not null or b.student_id is distinct from flight.student_id
      ))
    or exists (select 1 from public.account_transactions t where t.flight_log_id = flight.id and t.verified_status is distinct from 'rejected')
    or exists (select 1 from public.manual_flight_invoice_reviews r where r.flight_log_id = flight.id)
    or exists (select 1 from public.flight_charge_split_approvals a where a.flight_log_id = flight.id)
    or exists (select 1 from public.xero_sync_queue q where q.entity_id = flight.id and q.status <> 'cancelled') then
    raise exception 'This flight has billing activity or is outside the shared charge workflow. Review it before adding a payer.';
  end if;

  if p_quote->'basis' is distinct from private.manual_flight_invoice_basis(flight) then
    raise exception 'The flight changed after the preview. Review the updated charge.';
  end if;
  if reviewed_total is null or reviewed_total not between 2 and 2147483647
    or p_second_cents is null or p_second_cents <= 0 or p_second_cents >= reviewed_total
    or reviewed_levy is null or reviewed_levy < 0 or reviewed_levy >= reviewed_total then
    raise exception 'Enter a positive amount for each payer within the reviewed flight total.';
  end if;
  if (flight.calculated_cost is not null and round(flight.calculated_cost * 100) <> reviewed_total)
    or (flight.total_cost is not null and round(flight.total_cost * 100) <> reviewed_total)
    or (flight.flight_type_id is not null and flight.flight_type_id <> rate_id) then
    raise exception 'The preview must match the charge already recorded on this flight.';
  end if;
  if not exists (
    select 1 from public.aircraft_rates ar join public.flight_types ft on ft.id = ar.flight_type_id
    where ar.aircraft_id = flight.aircraft_id and ft.id = rate_id and ft.active
      and ar.charge_type in ('tach', 'flat', 'per_pax')
      and ft.name !~* '\m(tif|trial|voucher)\M'
  ) then raise exception 'Choose an active billable rate for this flight.'; end if;

  perform id from public.users where id in (flight.student_id, p_second_payer)
    and is_active and coalesce(portal_access_scope, 'full') = 'full' order by id for share;
  get diagnostics active_payers = row_count;
  if active_payers <> 2 then
    raise exception 'Choose two different active portal members.';
  end if;

  -- Preserve exactly the levy cents reviewed in the invoice preview.
  select coalesce(jsonb_agg(jsonb_build_object('name', line.name, 'basis', 'flight',
      'amount', round(line.quantity * line."unitAmount", 2))), '[]'::jsonb),
    coalesce(sum(round(line.quantity * line."unitAmount" * 100)), 0)
  into levy_lines, levy_line_cents
  from jsonb_to_recordset(p_quote->'lines'->'levies') as line(name text, quantity numeric, "unitAmount" numeric);
  if levy_line_cents <> reviewed_levy then raise exception 'The reviewed levy lines no longer match the charge.'; end if;

  insert into public.flight_charge_shares(flight_log_id, payer_id, payer_order, amount_cents)
  values (flight.id, flight.student_id, 1, reviewed_total - p_second_cents),
         (flight.id, p_second_payer, 2, p_second_cents);

  update public.flight_logs set has_shared_charge = true, financial_capture_suppressed = false,
    flight_type_id = rate_id, invoice_rate_type_id = null, payment_type = null,
    calculated_cost = reviewed_total / 100.0, total_cost = reviewed_total / 100.0,
    aircraft_levy_amount = reviewed_levy / 100.0, aircraft_levy_snapshot = levy_lines,
    payment_status = 'pending', xero_sync_status = null
    where id = flight.id returning * into flight;
  if round(flight.calculated_cost * 100) is distinct from reviewed_total
    or round(flight.total_cost * 100) is distinct from reviewed_total then
    raise exception 'The saved flight charge did not match the preview. Review its rate and try again.';
  end if;

  insert into public.admin_audit_log(actor_id, action, area, table_name, record_id, old_data, new_data, changed_fields, metadata)
  values(p_actor, 'UPDATE', 'billing', 'flight_logs', flight.id::text,
    jsonb_build_object('has_shared_charge', false), jsonb_build_object('has_shared_charge', true),
    array['has_shared_charge', 'flight_type_id', 'calculated_cost'],
    jsonb_build_object('event', 'shared_charge_added', 'rateId', rate_id, 'totalCents', reviewed_total,
      'levyCents', reviewed_levy, 'secondPayerId', p_second_payer, 'secondCents', p_second_cents, 'reason', p_quote->>'reason'));
end $$;

revoke all on function public.share_existing_flight_charge(uuid, uuid, uuid, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.share_existing_flight_charge(uuid, uuid, uuid, bigint, jsonb) to service_role;

insert into private.function_permission_manifest
  (signature, function_name, classification, allowed_roles, security_definer, fixed_search_path, rationale, reviewed_at)
values ('public.share_existing_flight_charge(p_flight_id uuid, p_actor uuid, p_second_payer uuid, p_second_cents bigint, p_quote jsonb)',
  'share_existing_flight_charge', 'service_worker', array['service_role'], true, true,
  'Convert an unbilled flight to reviewed payer shares through the MFA administrator edge handler.', current_date);
select private.assert_function_permission_manifest();
