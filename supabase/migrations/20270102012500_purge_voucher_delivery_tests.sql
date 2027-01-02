-- Test delivery evidence only. Never touch issued vouchers or live payments.
-- Shorter eligibility windows are still valid. A long one must not outlive retention.
update public.trial_voucher_delivery_tests
   set expires_at = created_at + interval '48 hours'
 where expires_at > created_at + interval '48 hours';

alter table public.trial_voucher_delivery_tests
  add constraint voucher_delivery_test_max_age
  check (expires_at <= created_at + interval '48 hours');

create index trial_voucher_delivery_tests_created_idx
  on public.trial_voucher_delivery_tests (created_at);

-- Age is measured from registration regardless of delivery status. Stateless so
-- the next run also catches up after a maintenance window.
select cron.schedule(
  'bfc-purge-voucher-delivery-tests',
  '* * * * *',
  $purge$
    delete from public.trial_voucher_delivery_tests
    where created_at <= now() - interval '48 hours';
  $purge$
);
