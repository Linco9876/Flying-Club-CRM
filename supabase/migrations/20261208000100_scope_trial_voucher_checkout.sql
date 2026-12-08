alter table public.stripe_connect_settings
  add column voucher_checkout_enabled boolean;

comment on column public.stripe_connect_settings.voucher_checkout_enabled is
  'Voucher-only checkout control. Null preserves the previous general billing setting until an administrator chooses a voucher setting.';

create function private.reset_voucher_checkout_on_stripe_connection_change()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  if new.voucher_checkout_enabled is not null and (
    old.stripe_user_id is distinct from new.stripe_user_id
    or old.stripe_mode is distinct from new.stripe_mode
  ) then
    new.voucher_checkout_enabled := false;
  end if;
  return new;
end;
$$;

revoke all on function private.reset_voucher_checkout_on_stripe_connection_change() from public, anon, authenticated, service_role;

create trigger reset_voucher_checkout_on_stripe_connection_change
before update on public.stripe_connect_settings
for each row execute function private.reset_voucher_checkout_on_stripe_connection_change();

alter table public.xero_sync_settings
  add column voucher_sync_enabled_at timestamptz,
  add column voucher_revenue_account_code text;

alter table public.xero_sync_queue
  drop constraint xero_sync_queue_action_check,
  add constraint xero_sync_queue_action_check check (
    action in ('upsert_contact', 'create_invoice', 'apply_payment', 'sync_transaction',
      'sync_voucher', 'sync_voucher_redemption', 'sync_membership')
  );

-- Lease only live Stripe vouchers paid on or after this workflow's explicit activation.
create function public.lease_scoped_voucher_sync(p_worker_id text)
returns setof public.xero_sync_queue
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('scoped-voucher-sync', 0));

  update public.xero_sync_queue
  set status = 'needs_review',
      last_error = 'Voucher sync timed out. Reconcile Xero before retrying.',
      updated_at = now()
  where entity_type = 'voucher' and action in ('sync_voucher', 'sync_voucher_redemption')
    and status = 'processing' and lease_expires_at < now();

  if exists (
    select 1 from public.xero_sync_queue
    where entity_type = 'voucher' and action in ('sync_voucher', 'sync_voucher_redemption') and status = 'processing'
  ) then
    return;
  end if;

  select q.id into v_id
  from public.xero_sync_queue q
  join public.trial_flight_vouchers v on v.id = q.entity_id
  join public.xero_sync_settings s on s.id and s.sync_gift_vouchers
  join public.xero_connection_settings c on c.id and c.posting_enabled
  where q.entity_type = 'voucher' and q.action in ('sync_voucher', 'sync_voucher_redemption')
    and q.status = 'pending' and q.next_attempt_at <= now()
    and q.origin_verified and q.tenant_id_snapshot = c.tenant_id
    and c.tenant_id = c.expected_tenant_id
    and q.mapping_version_id is not null
    and v.payment_source = 'stripe' and v.payment_status = 'paid'
    and v.stripe_mode = 'live' and not v.is_test_mode
    and v.paid_at >= s.voucher_sync_enabled_at
  order by q.priority, q.created_at
  for update of q skip locked
  limit 1;

  return query
    update public.xero_sync_queue
    set status = 'processing', lease_token = gen_random_uuid(), leased_at = now(),
      lease_expires_at = now() + interval '5 minutes', worker_id = p_worker_id, updated_at = now()
    where id = v_id
    returning *;
end;
$$;

revoke all on function public.lease_scoped_voucher_sync(text) from public, anon, authenticated;
grant execute on function public.lease_scoped_voucher_sync(text) to service_role;

CREATE OR REPLACE FUNCTION "public"."queue_xero_voucher_sync_from_flight_log"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  settings_row public.xero_sync_settings%ROWTYPE;
  linked_voucher_id uuid;
  voucher_payment_status text;
BEGIN
  SELECT * INTO settings_row
  FROM public.xero_sync_settings
  WHERE id = true;

  IF COALESCE(settings_row.sync_gift_vouchers, false) IS NOT TRUE THEN
    RETURN NEW;
  END IF;

  IF NEW.booking_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT v.id, v.payment_status
  INTO linked_voucher_id, voucher_payment_status
  FROM public.bookings b
  JOIN public.trial_flight_vouchers v
    ON v.id = b.trial_flight_voucher_id
  WHERE b.id = NEW.booking_id
    AND (settings_row.voucher_sync_enabled_at IS NULL OR (
      v.payment_source = 'stripe' AND v.stripe_mode = 'live' AND NOT v.is_test_mode
      AND v.paid_at >= settings_row.voucher_sync_enabled_at
      AND v.xero_redemption_journal_id IS NULL
    ));

  IF linked_voucher_id IS NULL OR voucher_payment_status <> 'paid' THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.xero_sync_queue(entity_type, entity_id, action, status, priority, payload)
  VALUES (
    'voucher',
    linked_voucher_id,
    case when settings_row.voucher_sync_enabled_at is null then 'sync_voucher' else 'sync_voucher_redemption' end,
    'pending',
    76,
    jsonb_build_object('reason', 'flight_logged', 'flight_log_id', NEW.id)
  )
  ON CONFLICT (entity_type, entity_id, action) WHERE status IN ('pending','processing')
  DO UPDATE SET
    payload = public.xero_sync_queue.payload || EXCLUDED.payload,
    updated_at = now(),
    next_attempt_at = now();

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION "public"."queue_xero_voucher_sync_from_voucher"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  settings_row public.xero_sync_settings%ROWTYPE;
  should_queue boolean := false;
  queue_reason text := 'voucher_updated';
BEGIN
  SELECT * INTO settings_row
  FROM public.xero_sync_settings
  WHERE id = true;

  IF COALESCE(settings_row.sync_gift_vouchers, false) IS NOT TRUE THEN
    RETURN NEW;
  END IF;

  IF settings_row.voucher_sync_enabled_at IS NOT NULL AND (
    NEW.payment_source IS DISTINCT FROM 'stripe'
    OR NEW.stripe_mode IS DISTINCT FROM 'live'
    OR NEW.is_test_mode IS DISTINCT FROM false
    OR NEW.paid_at IS NULL
    OR NEW.paid_at < settings_row.voucher_sync_enabled_at
    OR NEW.xero_sale_bank_transaction_id IS NOT NULL
  ) THEN
    RETURN NEW;
  END IF;

  IF NEW.payment_status = 'paid' THEN
    IF TG_OP = 'INSERT' THEN
      should_queue := true;
      queue_reason := 'voucher_inserted_paid';
    ELSIF NEW.payment_status IS DISTINCT FROM OLD.payment_status THEN
      should_queue := true;
      queue_reason := 'voucher_paid';
    ELSIF NEW.payment_source IS DISTINCT FROM OLD.payment_source
       OR NEW.payer_user_id IS DISTINCT FROM OLD.payer_user_id
       OR NEW.paid_at IS DISTINCT FROM OLD.paid_at
       OR NEW.booked_booking_id IS DISTINCT FROM OLD.booked_booking_id
       OR NEW.status IS DISTINCT FROM OLD.status THEN
      should_queue := true;
      queue_reason := 'voucher_updated';
    END IF;
  END IF;

  IF should_queue THEN
    INSERT INTO public.xero_sync_queue(entity_type, entity_id, action, status, priority, payload)
    VALUES (
      'voucher',
      NEW.id,
      'sync_voucher',
      'pending',
      75,
      jsonb_build_object('reason', queue_reason, 'payment_source', NEW.payment_source)
    )
    ON CONFLICT (entity_type, entity_id, action) WHERE status IN ('pending','processing')
    DO UPDATE SET
      payload = public.xero_sync_queue.payload || EXCLUDED.payload,
      updated_at = now(),
      next_attempt_at = now();

    NEW.xero_sync_status := 'queued';
    NEW.xero_sync_error := NULL;
  END IF;

  RETURN NEW;
END;
$$;

create or replace function public.lease_next_xero_sync_job(
  p_worker_id text,
  p_lease_seconds integer default 90
)
returns setof public.xero_sync_queue
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  leased_id uuid;
  active_tenant text;
  expected_tenant text;
  can_post boolean;
begin
  select tenant_id, expected_tenant_id, posting_enabled
  into active_tenant, expected_tenant, can_post
  from public.xero_connection_settings
  where id = true;

  if can_post is not true or active_tenant is null or expected_tenant is null
    or active_tenant <> expected_tenant then
    return;
  end if;

  select queue.id into leased_id
  from public.xero_sync_queue queue
  where queue.status = 'pending'
    and not (
      queue.entity_type = 'voucher' and queue.action in ('sync_voucher', 'sync_voucher_redemption')
      and exists (select 1 from public.xero_sync_settings s where s.id and s.voucher_sync_enabled_at is not null)
    )
    and queue.next_attempt_at <= now()
    and (queue.lease_expires_at is null or queue.lease_expires_at <= now())
    and queue.tenant_id_snapshot = active_tenant
    and queue.origin_verified is true
  order by queue.priority asc, queue.created_at asc
  for update skip locked
  limit 1;

  if leased_id is null then
    return;
  end if;

  return query
  update public.xero_sync_queue
  set
    status = 'processing',
    lease_token = gen_random_uuid(),
    leased_at = now(),
    lease_expires_at = now() + make_interval(secs => greatest(30, least(p_lease_seconds, 600))),
    worker_id = nullif(btrim(p_worker_id), ''),
    updated_at = now()
  where id = leased_id
  returning *;
end;
$$;

insert into private.function_permission_manifest(signature,function_name,classification,allowed_roles,security_definer,fixed_search_path,rationale,reviewed_at)
values ('public.lease_scoped_voucher_sync(p_worker_id text)', 'lease_scoped_voucher_sync', 'service_worker', array['service_role'], false, true,
  'Leases only live Stripe vouchers after the verified Xero workflow is explicitly enabled.', date '2026-12-08');

select private.assert_function_permission_manifest();
