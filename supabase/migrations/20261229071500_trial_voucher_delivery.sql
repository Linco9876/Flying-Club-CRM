-- GitHub's backup workflow may be delayed. Only wake the existing sender when
-- a paid or explicitly issued gift is due. The Edge Function atomically claims
-- delivery, including when the two schedulers overlap.
create or replace function private.dispatch_due_trial_voucher_emails()
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  worker text;
begin
  if not exists (
    select from public.trial_flight_vouchers v
    where v.send_to_recipient and v.recipient_delivery_at <= statement_timestamp()
      and v.delivered_at is null and v.checkout_intent <> 'book_now'
      and v.status in ('issued', 'redeemed', 'booked') and v.payment_status in ('manual','paid','waived')
      and (v.expires_at is null or v.expires_at >= statement_timestamp())
      and (v.email_delivery_claimed_at is null or v.email_delivery_claimed_at < statement_timestamp() - interval '15 minutes')
  ) then return null; end if;

  select decrypted_secret into worker from vault.decrypted_secrets where name='notification_push_worker_secret' limit 1;
  if nullif(worker, '') is null then raise exception 'Voucher delivery worker unavailable'; end if;
  return net.http_post(
    url := 'https://kcfjnpngnouyvcuvfleu.supabase.co/functions/v1/send-trial-voucher-email',
    headers := jsonb_build_object('Content-Type','application/json','X-Push-Worker-Secret',worker),
    body := jsonb_build_object('action','send-due'),
    timeout_milliseconds := 60000
  );
end $$;

revoke all on function private.dispatch_due_trial_voucher_emails() from public, anon, authenticated, service_role;
select cron.schedule('bfc-send-due-trial-vouchers','*/5 * * * *','select private.dispatch_due_trial_voucher_emails()');
