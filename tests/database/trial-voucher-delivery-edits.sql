do $$
declare
  gift uuid;
  initial_expiry timestamptz;
  later timestamptz := statement_timestamp() + interval '10 days';
  locked text;
begin
  insert into trial_flight_vouchers(status,payment_status,payment_source,send_to_recipient,recipient_email,
    recipient_delivery_at,stripe_checkout_session_id,payment_amount,checkout_intent,is_test_mode)
    values ('draft','pending','stripe',true,'old@example.test',now()-interval '1 minute','session',300,'gift_certificate',true)
    returning id into gift;
  begin
    update trial_flight_vouchers set recipient_name='Not admin' where id=gift;
    raise exception 'Non-admin edited delivery';
  exception when insufficient_privilege then null; end;
  perform set_config('test.admin','yes',true);

  begin
    update trial_flight_vouchers set recipient_email='bad address' where id=gift;
    raise exception 'Accepted invalid address';
  exception when check_violation then null; end;
  begin
    update trial_flight_vouchers set recipient_delivery_at=now()-interval '1 hour' where id=gift;
    raise exception 'Accepted past time';
  exception when check_violation then null; end;
  begin
    update trial_flight_vouchers set recipient_name='New', payment_amount=1 where id=gift;
    raise exception 'Changed price during edit';
  exception when check_violation then null; end;
  update trial_flight_vouchers set recipient_name=' New ',recipient_email=' new@example.test ',recipient_delivery_at=null
    where id=gift and delivery_revision=0;
  assert (select recipient_delivery_at is null and delivery_revision=1 and recipient_email='new@example.test'
    and recipient_name='New' and stripe_checkout_session_id='session' and payment_amount=300
    and payment_status='pending' and delivered_at is null from trial_flight_vouchers where id=gift);
  update trial_flight_vouchers set recipient_name='Stale' where id=gift and delivery_revision=0;
  assert not found;
  update trial_flight_vouchers set recipient_delivery_at=later where id=gift;
  update trial_flight_vouchers set status='issued', payment_status='paid',paid_at=now() where id=gift
    returning expires_at into initial_expiry;
  assert initial_expiry=private.trial_voucher_expiry(later);
  update trial_flight_vouchers set recipient_name='Too late' where id=gift and status='draft' and payment_status='pending';
  assert not found;
  later := later + interval '1 month';
  update trial_flight_vouchers set recipient_delivery_at=later where id=gift;
  assert (select expires_at=private.trial_voucher_expiry(later) and expires_at>initial_expiry
    from trial_flight_vouchers where id=gift);
  update trial_flight_vouchers set recipient_delivery_at=null where id=gift;
  assert (select recipient_delivery_at=statement_timestamp() and expires_at=private.trial_voucher_expiry(later)
    and delivered_at is null and delivery_revision=4 from trial_flight_vouchers where id=gift);

  foreach locked in array array['email_delivery_claimed_at=now()', 'delivered_at=now()', 'redeemed_at=now()',
    'booked_booking_id=gen_random_uuid()', 'checkout_intent=''book_now''', 'payment_status=''refunded''',
    'status=''cancelled''', 'payment_source=''manual'''] loop
    begin
      execute 'update trial_flight_vouchers set '||locked||' where id=$1' using gift;
      begin
        update trial_flight_vouchers set recipient_email='blocked@example.test' where id=gift;
        raise exception 'Edit allowed while locked by %',locked;
      exception when check_violation then null; end;
      raise sqlstate 'Z0001'; -- reset this case only
    exception when sqlstate 'Z0001' then null; end;
  end loop;
end $$;
rollback;
