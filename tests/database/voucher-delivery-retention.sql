-- Run on an isolated test database with the voucher delivery migrations applied.
-- Exercise the scheduled SQL against a temporary copy, never the real table.
begin;
create temp table test_delivery_copy
  (like public.trial_voucher_delivery_tests including all) on commit drop;
do $test$
declare
  cleanup text;
  state text;
  age interval;
begin
  select command into strict cleanup from cron.job
    where jobname = 'bfc-purge-voucher-delivery-tests' and schedule = '* * * * *' and active;
  assert trim(cleanup) like '%delete from public.trial_voucher_delivery_tests%';
  cleanup := replace(cleanup, 'public.trial_voucher_delivery_tests', 'pg_temp.test_delivery_copy');
  foreach state in array array['pending','sending','accepted','review'] loop
    foreach age in array array[interval '49 hours', interval '48 hours', interval '47 hours 59 minutes 59 seconds'] loop
      insert into test_delivery_copy
        (id, checkout_session_id, product_id, amount_cents, recipient_email,
         created_at, expires_at, status, claimed_at, accepted_at)
      values (gen_random_uuid(), 'cs_test_' || gen_random_uuid(), gen_random_uuid(), 18000,
              'fixture@example.invalid', now()-age, now()-age+interval '48 hours', state,
              case when state <> 'pending' then now()-age end,
              case when state = 'accepted' then now()-age end);
    end loop;
  end loop;
  begin
    update test_delivery_copy set expires_at = created_at + interval '49 hours';
    raise exception 'Overlong test eligibility accepted';
  exception when check_violation then null;
  end;
  execute cleanup;
  assert (select count(*)=4 and count(distinct status)=4 and
          bool_and(created_at>now()-interval '48 hours') from test_delivery_copy);
  execute cleanup;
  assert (select count(*)=4 from test_delivery_copy);
end
$test$;
rollback;
