alter table public.ground_session_logs
  add column billing_pricing_mode text check (billing_pricing_mode in ('fixed', 'flight_type_hourly')),
  add column billing_unit_amount numeric check (billing_unit_amount >= 0),
  add column billing_prepaid boolean not null default false,
  add column invoice_approval jsonb,
  add column credit_requested_by uuid,
  add column if not exists xero_invoice_synced_at timestamptz,
  add column if not exists xero_payment_id text,
  add column if not exists xero_payment_synced_at timestamptz,
  add column if not exists xero_last_synced_at timestamptz;

-- The currently configured price is recalculated at save, then frozen for review.
create or replace function public.apply_ground_session_rate_matrix()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  selected_pricing_mode text;
  selected_fixed_rate numeric;
  selected_hourly_rate numeric;
  selected_rate_enabled boolean;
  billable_hours numeric;
  expected_charge numeric := new.calculated_cost;
  type_name text;
begin
  if new.description_option_id is null then
    raise exception 'A Ground Session Type is required.';
  end if;

  billable_hours := greatest(0.25, ceil(greatest(new.duration_hours, 0) * 4) / 4);
  new.duration_hours := billable_hours;

  if coalesce(new.financial_capture_suppressed, false) then
    new.billing_pricing_mode := null;
    new.billing_unit_amount := null;
    new.billing_prepaid := false;
    new.flight_type_id := null;
    new.payment_type := null;
    new.calculated_cost := null;
    new.payment_status := null;
    return new;
  end if;

  select pricing_mode, fixed_rate
  into selected_pricing_mode, selected_fixed_rate
  from public.ground_session_description_options
  where id = new.description_option_id
    and active = true;

  if selected_pricing_mode is null then
    raise exception 'The selected Ground Session Type is unavailable.';
  end if;

  new.billing_pricing_mode := selected_pricing_mode;
  if selected_pricing_mode = 'fixed' then
    new.calculated_cost := round(greatest(coalesce(selected_fixed_rate, 0), 0), 2);
    new.billing_unit_amount := new.calculated_cost;
  end if;
  if selected_pricing_mode = 'flight_type_hourly' or new.calculated_cost > 0 then
    select name into type_name
    from public.flight_types where id = new.flight_type_id and active;
    if not found then
      raise exception 'Select an available Payment Type for this ground session.';
    end if;
  end if;

  new.billing_prepaid := coalesce(regexp_replace(lower(type_name), '[-_ ]', '', 'g') in ('prepaid', 'pilotaccount'), false);
  new.payment_type := null;

  if selected_pricing_mode = 'flight_type_hourly' then
    select rate.enabled, rate.hourly_rate
    into selected_rate_enabled, selected_hourly_rate
    from public.ground_session_rates rate
    join public.flight_types payment_type
      on payment_type.id = rate.flight_type_id
     and payment_type.active = true
    where rate.description_option_id = new.description_option_id
      and rate.flight_type_id = new.flight_type_id;

    if coalesce(selected_rate_enabled, false) is not true
      or coalesce(selected_hourly_rate, 0) <= 0 then
      raise exception
        'This Payment Type does not have an hourly rate configured for the selected Ground Session Type.';
    end if;

    new.billing_unit_amount := selected_hourly_rate;
    new.calculated_cost := round(selected_hourly_rate * billable_hours, 2);
  end if;

  if expected_charge is distinct from new.calculated_cost then
    raise exception 'The ground-session charge changed. Reopen the form and review the updated amount.';
  end if;
  new.payment_status := case when new.calculated_cost = 0 then 'free' else 'pending' end;
  return new;
end;
$$;

-- Include charge-only edits so staff cannot bypass the rate calculation.
drop trigger ground_session_logs_apply_rate_matrix on public.ground_session_logs;
create trigger ground_session_logs_apply_rate_matrix
before insert or update of duration_hours, description_option_id, flight_type_id, calculated_cost
on public.ground_session_logs for each row
execute function public.apply_ground_session_rate_matrix();

create function private.guard_ground_session_billing()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  old_row jsonb;
  new_row jsonb;
  protected_column text;
  accounting_columns constant text[] := array[
    'invoice_approval', 'credit_requested_by', 'xero_invoice_id', 'xero_invoice_number',
    'xero_invoice_status', 'xero_invoice_synced_at', 'xero_payment_id',
    'xero_payment_synced_at', 'xero_last_synced_at', 'xero_tenant_id', 'xero_origin_verified',
    'xero_sync_status', 'xero_sync_error'
  ];
begin
  if tg_op <> 'INSERT' and (old.invoice_approval is not null or old.xero_invoice_id is not null) then
    if tg_op = 'DELETE' then
      raise exception 'This ground session has an approved or linked invoice.';
    end if;
    if (to_jsonb(old) - accounting_columns - array['payment_status', 'updated_at', 'training_record_status'])
       is distinct from (to_jsonb(new) - accounting_columns - array['payment_status', 'updated_at', 'training_record_status']) then
      raise exception 'Review the approved invoice before changing this ground session.';
    end if;
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;

  if current_user in ('authenticated', 'anon') then
    old_row := case when tg_op = 'UPDATE' then to_jsonb(old) else jsonb_build_object('xero_origin_verified', false) end;
    new_row := to_jsonb(new);
    foreach protected_column in array accounting_columns loop
      if nullif(new_row->protected_column, 'null'::jsonb)
          is distinct from nullif(old_row->protected_column, 'null'::jsonb) then
        raise exception 'Ground-session invoice and payment details can only be updated through invoice review.';
      end if;
    end loop;

    if tg_op = 'UPDATE' and (new.financial_capture_suppressed is distinct from old.financial_capture_suppressed
        or new.billing_pricing_mode is distinct from old.billing_pricing_mode
        or new.billing_unit_amount is distinct from old.billing_unit_amount
        or new.billing_prepaid is distinct from old.billing_prepaid
        or new.payment_status is distinct from old.payment_status
        or new.payment_type is distinct from old.payment_type) then
      raise exception 'Ground-session billing changes must use the configured payment type and rate.';
    end if;
  end if;

  if tg_op = 'UPDATE' then
    new.updated_at := clock_timestamp();
  end if;
  return new;
end;
$$;

revoke all on function private.guard_ground_session_billing() from public, anon, authenticated, service_role;

-- This guard runs before the pricing trigger sets derived fields.
create trigger ground_session_logs_accounting_guard
before insert or update or delete on public.ground_session_logs for each row
execute function private.guard_ground_session_billing();

create index ground_session_invoice_review_queue
on public.ground_session_logs (start_time desc, id desc)
where billing_pricing_mode is not null and calculated_cost > 0;

-- A repeated save of one booking must never produce a second billable log.
create unique index ground_session_billing_booking_once
on public.ground_session_logs (booking_id)
where billing_pricing_mode is not null and booking_id is not null;

select private.assert_function_permission_manifest();
