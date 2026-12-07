\set ON_ERROR_STOP on
begin;
create schema private;
create table private.function_permission_manifest (
  signature text, function_name text, classification text, allowed_roles text[],
  security_definer boolean, fixed_search_path boolean, rationale text, reviewed_at date
);
create function private.assert_function_permission_manifest() returns void language sql as $$select$$;
create table public.stripe_connect_settings (
  id boolean primary key, stripe_user_id text, stripe_mode text
);
create table public.xero_sync_settings (id boolean primary key, sync_gift_vouchers boolean);
create table public.xero_connection_settings (id boolean primary key, tenant_id text, expected_tenant_id text, posting_enabled boolean);
create table public.trial_flight_vouchers (
  id uuid primary key default gen_random_uuid(), payment_source text, payment_status text,
  stripe_mode text, is_test_mode boolean, paid_at timestamptz, payer_user_id uuid,
  booked_booking_id uuid, status text, xero_sync_status text, xero_sync_error text,
  xero_redemption_journal_id text, xero_sale_bank_transaction_id text
);
create table public.bookings (id uuid, trial_flight_voucher_id uuid);
create table public.flight_logs (id uuid, booking_id uuid);
create table public.xero_sync_queue (
  id uuid primary key default gen_random_uuid(), entity_type text, entity_id uuid, action text, status text,
  priority integer default 75, payload jsonb, last_error text, worker_id text, mapping_version_id uuid,
  tenant_id_snapshot text default 'BFC', origin_verified boolean default true,
  next_attempt_at timestamptz default now(), created_at timestamptz default now(), updated_at timestamptz default now(),
  lease_token uuid, leased_at timestamptz, lease_expires_at timestamptz,
  constraint xero_sync_queue_action_check check (action in ('create_invoice', 'sync_voucher'))
);

create unique index xero_sync_queue_one_open_item on public.xero_sync_queue (entity_type, entity_id, action)
  where status in ('pending','processing');

\ir ../../supabase/migrations/20261208000100_scope_trial_voucher_checkout.sql

create trigger queue_voucher before insert or update on public.trial_flight_vouchers
  for each row execute function public.queue_xero_voucher_sync_from_voucher();
create trigger queue_logged_voucher before insert or update on public.flight_logs
  for each row execute function public.queue_xero_voucher_sync_from_flight_log();

insert into public.stripe_connect_settings values (true, 'acct_club', 'live', null);
insert into public.xero_sync_settings values (true, false, null, null);
insert into public.xero_connection_settings values (true, 'BFC', 'BFC', true);

do $$
declare
  live_id uuid;
  old_id uuid;
  booking_id uuid := gen_random_uuid();
  claimed uuid;
begin
  update public.stripe_connect_settings set voucher_checkout_enabled = true;
  update public.stripe_connect_settings set stripe_mode = 'test';
  if (select voucher_checkout_enabled from public.stripe_connect_settings) is distinct from false then
    raise exception 'A change of mode must pause scoped checkout';
  end if;
  update public.stripe_connect_settings set voucher_checkout_enabled = true;
  update public.stripe_connect_settings set stripe_user_id = 'acct_other';
  if (select voucher_checkout_enabled from public.stripe_connect_settings) is distinct from false then
    raise exception 'A change of account must pause scoped checkout';
  end if;

  insert into public.trial_flight_vouchers (payment_source,payment_status,stripe_mode,is_test_mode,paid_at)
    values ('stripe','paid','live',false,now() - interval '1 day') returning id into old_id;
  if exists(select 1 from public.xero_sync_queue) then raise exception 'Disabled voucher sync queued work'; end if;
  update public.xero_sync_settings set sync_gift_vouchers = true, voucher_sync_enabled_at = now();
  update public.trial_flight_vouchers set status = 'booked' where id = old_id;
  insert into public.trial_flight_vouchers (payment_source,payment_status,stripe_mode,is_test_mode,paid_at)
    values ('stripe','paid','test',true,now()), ('manual','paid','live',false,now());
  if exists(select 1 from public.xero_sync_queue) then raise exception 'Historical, test or manual vouchers queued'; end if;
  insert into public.trial_flight_vouchers (payment_source,payment_status,stripe_mode,is_test_mode,paid_at)
    values ('stripe','paid','live',false,now()) returning id into live_id;
  if (select count(*) from public.xero_sync_queue where entity_id = live_id) <> 1 then raise exception 'Expected one live sale job'; end if;
  update public.xero_sync_queue set mapping_version_id = gen_random_uuid();
  insert into public.xero_sync_queue (entity_type, entity_id, action, status)
    values ('flight_invoice', gen_random_uuid(), 'create_invoice', 'pending');

  select entity_id into claimed from public.lease_scoped_voucher_sync('fixture');
  if claimed is distinct from live_id then raise exception 'Wrong scoped worker lease'; end if;
  if exists (select 1 from public.lease_scoped_voucher_sync('fixture')) then raise exception 'Lease repeated'; end if;
  update public.trial_flight_vouchers set status = 'booked' where id = live_id;
  if (select count(*) from public.xero_sync_queue where entity_id = live_id) <> 1 then
    raise exception 'An update during sale processing duplicated the job';
  end if;
  update public.trial_flight_vouchers set xero_sale_bank_transaction_id = 'sale-confirmed' where id = live_id;
  update public.xero_sync_queue set status = 'synced' where entity_id = live_id;
  insert into public.bookings values (booking_id, live_id);
  insert into public.flight_logs values (gen_random_uuid(), booking_id);
  if not exists (select 1 from public.xero_sync_queue where entity_id = live_id and action = 'sync_voucher_redemption' and status = 'pending' and payload->>'reason' = 'flight_logged') then
    raise exception 'A logged voucher flight must queue redemption';
  end if;
  select entity_id into claimed from public.lease_next_xero_sync_job('fixture');
  if claimed is null or claimed = live_id then raise exception 'General worker claimed a scoped voucher'; end if;
end;
$$;
rollback;
