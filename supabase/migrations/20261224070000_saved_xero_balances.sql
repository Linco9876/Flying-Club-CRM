-- Read models only. No account identifiers or balances are exposed through the client API.
create table public.xero_balance_snapshots (
  tenant_id text not null,
  contact_id text not null,
  checked_at timestamptz not null,
  overpayment_cents bigint not null check (overpayment_cents >= 0),
  prepayment_cents bigint not null check (prepayment_cents >= 0),
  credit_note_cents bigint not null check (credit_note_cents >= 0),
  outstanding_cents bigint not null check (outstanding_cents >= 0),
  primary key (tenant_id, contact_id)
);

-- Keep locally requested refreshes separate from signed Xero receipts.
create table public.xero_balance_requests (
  tenant_id text not null,
  contact_id text not null,
  requested_at timestamptz not null,
  primary key (tenant_id, contact_id)
);
alter table public.xero_balance_requests enable row level security;
revoke all on public.xero_balance_requests from public, anon, authenticated;
grant select, insert, update, delete on public.xero_balance_requests to service_role;

create table public.xero_balance_sync_state (
  tenant_id text primary key,
  last_sweep timestamptz,
  retry_after timestamptz
);

alter table public.xero_balance_snapshots enable row level security;
alter table public.xero_balance_sync_state enable row level security;
revoke all on public.xero_balance_snapshots, public.xero_balance_sync_state from public, anon, authenticated;
grant select, insert, update on public.xero_balance_snapshots, public.xero_balance_sync_state to service_role;

-- Use the start of the Xero read as the version. A slow sweep cannot undo a newer pilot refresh.
create function private.guard_xero_balance_snapshot()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.checked_at >= new.checked_at then return null; end if;
  return new;
end;
$$;
revoke all on function private.guard_xero_balance_snapshot() from public, anon, authenticated, service_role;
create trigger guard_xero_balance_snapshot before update on public.xero_balance_snapshots
  for each row execute function private.guard_xero_balance_snapshot();

create function private.invoke_xero_balance_worker()
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  tenant text;
  worker_secret text;
  sweep boolean;
  used_slots integer;
begin
  select tenant_id into tenant from public.xero_connection_settings
    where id and disconnected_at is null and tenant_id = expected_tenant_id;
  if tenant is null or not exists (
    select 1 from public.financial_operation_controls where id and billing_actions_enabled
  ) or exists (
    select 1 from public.xero_rate_limit_state where id and paused_until > now()
  ) then return null; end if;

  insert into public.xero_balance_sync_state(tenant_id) values (tenant) on conflict do nothing;
  select last_sweep is null or last_sweep <= now() - interval '24 hours' into sweep
  from public.xero_balance_sync_state where tenant_id = tenant and (retry_after is null or retry_after <= now())
  for update skip locked;
  if not found then return null; end if;

  select coalesce(sum(calls),0) into used_slots from private.xero_api_usage where expires_at > now();
  -- Leave headroom for invoice sync as well as the 200 interactive slots.
  -- Every request, including every page, must also pass the shared API limiter.
  sweep := sweep and used_slots <= 700;
  if used_slots > 740 or (not sweep and not exists (
    select 1 from public.xero_balance_requests where tenant_id = tenant
  ) and not exists (
    select 1 from public.xero_webhook_events where tenant_id = tenant and signature_valid
      and status = 'pending' and event_type in ('OVERPAYMENT','PREPAYMENT','CREDITNOTE')
  )) then return null; end if;

  select decrypted_secret into worker_secret from vault.decrypted_secrets
    where name = 'notification_push_worker_secret' limit 1;
  if nullif(worker_secret, '') is null then return null; end if;

  -- If the worker times out, back off. Successful runs release this immediately.
  update public.xero_balance_sync_state set retry_after = now() + interval '30 minutes' where tenant_id = tenant;
  return net.http_post(
    url := 'https://kcfjnpngnouyvcuvfleu.supabase.co/functions/v1/member-xero-balance',
    headers := jsonb_build_object('Content-Type','application/json','X-Push-Worker-Secret', worker_secret),
    body := jsonb_build_object('action','sync-saved-balances','sweep',sweep,'tenantId',tenant),
    timeout_milliseconds := 120000
  );
end;
$$;
revoke all on function private.invoke_xero_balance_worker() from public, anon, authenticated, service_role;

select cron.schedule('bfc-xero-saved-balances','*/4 * * * *','select private.invoke_xero_balance_worker()');
