create trigger resolve_booking_casual_contact before insert or update of is_guest_booking,guest_name,guest_email,guest_phone,casual_contact_id,booking_purpose,start_time
  on bookings for each row execute function private.resolve_booking_casual_contact();
do $$
declare
  plane uuid := gen_random_uuid();
  instructor uuid := gen_random_uuid();
  product uuid := gen_random_uuid();
  ticket uuid;
  visitor uuid;
  booked uuid;
  target uuid;
  starts timestamptz := now() + interval '17 days';
  ends timestamptz := starts + interval '75 minutes';
begin
  assert not exists(select 1 from users where portal_access_scope='trial_voucher' and is_active);
  assert exists(select 1 from users where portal_access_scope='full' and is_active);
  assert not has_function_privilege('anon','book_trial_flight_voucher_slot(uuid,uuid,uuid,uuid,timestamptz,timestamptz,text)','execute');
  assert not has_function_privilege('authenticated','book_trial_flight_voucher_slot(uuid,uuid,uuid,uuid,timestamptz,timestamptz,text)','execute');
  select id into strict ticket from trial_flight_vouchers where booking_guest_email='legacy@example.test' and redeemed_by_user_id is null;
  insert into aircraft values(plane,'serviceable',null);
  insert into trial_flight_voucher_products values(product,array[plane],array[instructor],40,'',true);
  update trial_flight_vouchers set product_id=product where id=ticket;
  begin
    perform book_trial_flight_voucher_slot(ticket,null,plane,instructor,starts,ends-interval '5 minutes','');
    raise exception 'Invalid duration permitted';
  exception when check_violation then null; end;
  assert not exists(select from casual_contacts);
  booked := book_trial_flight_voucher_slot(ticket,null,plane,instructor,starts,ends,'');
  select casual_contact_id into strict visitor from bookings where id=booked and is_guest_booking
    and payment_type='Gift Voucher' and booking_purpose='trial_flight' and guest_phone='0411111111'
    and student_id=(select id from users where portal_access_scope='guest_placeholder');
  assert (select name='Legacy Guest' and status='active' from casual_contacts where id=visitor);
  assert (select count(*) from users)=3;
  begin
    perform book_trial_flight_voucher_slot(ticket,null,plane,instructor,starts,ends,'');
    raise exception 'Double booking accepted';
  exception when check_violation then null; end;
  update bookings set status='cancelled' where id=booked;
  update casual_contacts set phone='0422222222' where id=visitor;
  booked := book_trial_flight_voucher_slot(ticket,null,plane,instructor,starts,ends,'');
  assert (select count(*) from casual_contacts)=1;
  assert (select phone='0422222222' from casual_contacts where id=visitor);
  insert into users(portal_access_scope,name,email) values('full','Family Member','legacy@example.test') returning id into target;
  perform merge_guest_history_for_new_profile(target,target);
  perform merge_guest_history_for_new_profile(target,instructor);
  assert (select is_guest_booking from bookings where id=booked);
  assert (select phone is null from users where id=target);
  assert (select promoted_to_user_id is null from casual_contacts where id=visitor);
  insert into flight_logs(id,booking_id,student_id) select gen_random_uuid(),booked,student_id from bookings where id=booked;
  insert into users(portal_access_scope,name,email) values('full','Student','new@example.test') returning id into target;
  perform promote_casual_contact_history(booked,target,true,instructor);
  assert (select promoted_to_user_id=target from casual_contacts where id=visitor);
  assert (select redeemed_by_user_id=target and booked_booking_id=booked from trial_flight_vouchers where id=ticket);
  assert (select student_id=target and not is_guest_booking and guest_name='Legacy Guest' from bookings where id=booked);
  assert (select student_id=target from flight_logs where booking_id=booked);
end $$;
rollback;
