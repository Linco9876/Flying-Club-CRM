create function private.invoke_xero_invoice_status_worker()
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  active_tenant text;
  worker_secret text;
begin
  select tenant_id into active_tenant
  from public.xero_connection_settings
  where id and disconnected_at is null and tenant_id = expected_tenant_id;

  if active_tenant is null or not exists (
    select 1 from public.xero_sync_settings where id and flight_invoice_status_sync_enabled
  ) or exists (
    select 1 from public.xero_rate_limit_state where id and paused_until > now()
  ) then
    return null;
  end if;

  -- Drain pending events every two minutes and sweep for missed events every ten minutes.
  if extract(minute from now())::integer % 10 <> 1 and not exists (
    select 1 from public.xero_webhook_events
    where tenant_id = active_tenant and signature_valid and status = 'pending'
      and event_type in ('INVOICE', 'PAYMENT')
  ) then
    return null;
  end if;

  select decrypted_secret into worker_secret
  from vault.decrypted_secrets where name = 'notification_push_worker_secret' limit 1;
  if nullif(worker_secret, '') is null then return null; end if;

  return net.http_post(
    url := 'https://kcfjnpngnouyvcuvfleu.supabase.co/functions/v1/xero-invoice-status-worker',
    headers := jsonb_build_object('Content-Type', 'application/json', 'X-Push-Worker-Secret', worker_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 90000
  );
end;
$$;

revoke all on function private.invoke_xero_invoice_status_worker() from public, anon, authenticated, service_role;

select cron.schedule(
  'bfc-xero-invoice-status',
  '1-59/2 * * * *',
  'select private.invoke_xero_invoice_status_worker()'
);
