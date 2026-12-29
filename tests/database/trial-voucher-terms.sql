create trigger prevent_trial_voucher_booking_overlap before insert or update on bookings
  for each row execute function prevent_trial_voucher_booking_overlap();
do $$
declare
  student uuid := gen_random_uuid();
  plane uuid := gen_random_uuid();
  instructor uuid := gen_random_uuid();
  product uuid := gen_random_uuid();
  ticket uuid;
  billable uuid;
  booked uuid;
  actual timestamptz;
  slot record;
  start_at timestamptz := now()+interval '1 day';
begin
  assert (select expires_at from trial_flight_vouchers limit 1) = '2029-12-29 23:59:59.999+11'::timestamptz;
  assert private.trial_voucher_expiry('2024-02-29 12:00+11') = '2027-02-28 23:59:59.999+11'::timestamptz;
  assert private.trial_voucher_expiry('2025-06-30 19:00Z') = '2028-07-01 23:59:59.999+10'::timestamptz;
  insert into aircraft values(plane, 'serviceable', null);
  insert into trial_flight_voucher_products values(product, array[plane], array[instructor], 20, '');
  for slot in select * from (values (20,45),(40,75),(60,90),(30,60)) as s(flight,minutes) loop
    update trial_flight_voucher_products set duration_minutes = slot.flight;
    insert into trial_flight_vouchers(status,product_id,payment_status,expires_at)
      values('draft',product,'pending',now()) returning id,expires_at into ticket,actual;
    assert actual is null;
    update trial_flight_vouchers set status='issued',payment_status='paid',paid_at=now() where id=ticket returning expires_at into actual;
    assert actual=private.trial_voucher_expiry(statement_timestamp());
    update trial_flight_vouchers set status='redeemed',redeemed_by_user_id=student,expires_at=now() where id=ticket;
    assert (select expires_at from trial_flight_vouchers where id=ticket)=actual;
    begin
      perform book_trial_flight_voucher_slot(ticket,student,plane,instructor,start_at,start_at+(case when slot.flight=20 then 50 when slot.flight=40 then 70 else 75 end)*interval '1 minute','');
      raise exception 'Wrong duration accepted';
    exception when check_violation then assert sqlerrm like 'Use the full booking time%'; end;
    booked := book_trial_flight_voucher_slot(ticket,student,plane,instructor,start_at,start_at+slot.minutes*interval '1 minute','');
    assert (select status='booked' and booked_booking_id=booked from trial_flight_vouchers where id=ticket);
    -- Move in place. Failed moves roll back without releasing the booking.
    update bookings set start_time=start_time+interval '1 hour',end_time=end_time+interval '1 hour' where id=booked;
    insert into bookings (start_time,end_time,status,aircraft_id) values
      (start_at+interval '4 hours',start_at+interval '6 hours','confirmed',plane);
    begin
      update bookings set start_time=start_time+interval '3 hours',end_time=end_time+interval '3 hours' where id=booked;
      raise exception 'Overlapping move accepted';
    exception when exclusion_violation then null; end;
    assert (select start_time=start_at+interval '1 hour' from bookings where id=booked);
    assert (select status='booked' and booked_booking_id=booked from trial_flight_vouchers where id=ticket);

    update bookings set status='cancelled' where id=booked;
    assert (select status='redeemed' and booked_booking_id is null and expires_at=actual from trial_flight_vouchers where id=ticket);
    booked := book_trial_flight_voucher_slot(ticket,student,plane,instructor,start_at,start_at+slot.minutes*interval '1 minute','');
    insert into flight_logs(booking_id) values(booked);
    update bookings set status='cancelled' where id=booked;
    assert (select status='booked' and booked_booking_id=booked from trial_flight_vouchers where id=ticket);
    start_at := start_at + interval '1 day';
  end loop;

  assert private.dispatch_due_trial_voucher_emails() is null;
  insert into trial_flight_vouchers(status,send_to_recipient,recipient_delivery_at,payment_status)
    values ('issued',true,now()+interval '2 days','paid') returning id,expires_at into ticket,actual;
  assert actual=private.trial_voucher_expiry(now()+interval '2 days');
  assert private.dispatch_due_trial_voucher_emails() is null;
  update trial_flight_vouchers set recipient_delivery_at=now()-interval '1 minute' where id=ticket;
  assert private.dispatch_due_trial_voucher_emails()=1;
  update trial_flight_vouchers set email_delivery_claimed_at=now() where id=ticket;
  assert private.dispatch_due_trial_voucher_emails() is null;
  update trial_flight_vouchers set email_delivery_claimed_at=now()-interval '16 minutes' where id=ticket;
  assert private.dispatch_due_trial_voucher_emails()=1;
  update trial_flight_vouchers set delivered_at=now() where id=ticket;
  assert private.dispatch_due_trial_voucher_emails() is null;

  insert into trial_flight_vouchers(status,product_id,payment_status,payment_amount)
    values ('issued',product,'paid',250) returning id into billable;
  insert into trial_flight_vouchers(status,product_id,payment_status,is_test_mode)
    values ('redeemed',product,'paid',true),('issued',product,'waived',false);
  alter table trial_flight_vouchers disable trigger apply_trial_voucher_terms;
  update trial_flight_vouchers set expires_at=now()-interval '1 day' where product_id=product;
  alter table trial_flight_vouchers enable trigger apply_trial_voucher_terms;
  begin
    insert into bookings(trial_flight_voucher_id,status,is_guest_booking,start_time,end_time,aircraft_id,instructor_id)
      values (billable,'confirmed',true,start_at,start_at+interval '60 minutes',plane,instructor);
    raise exception 'Expired guest voucher accepted before sweep';
  exception when check_violation then assert sqlerrm like '%expired%'; end;
  update xero_sync_settings set sync_gift_vouchers=true;
  assert private.expire_trial_vouchers()=3;
  assert private.expire_trial_vouchers()=0;
  assert (select count(*) from trial_flight_vouchers where status='booked')=4;
  assert (select xero_sync_status='needs_review' and status='expired' and payment_status='paid' from trial_flight_vouchers where id=billable);
  assert (select count(*) from trial_flight_vouchers where xero_sync_status='needs_review')=1;
  assert not exists(select from xero_sync_queue);
  begin
    update trial_flight_vouchers set status='issued' where id=billable;
    raise exception 'Expired voucher revived';
  exception when check_violation then null; end;
end $$;
rollback;
