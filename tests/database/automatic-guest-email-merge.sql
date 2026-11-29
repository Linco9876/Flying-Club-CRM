begin;
select set_config('request.jwt.claim.role','service_role',true);
do $test$
declare target uuid; target_email text; contact_id uuid; booking_id uuid; result jsonb; original_times jsonb; expected integer; v_actor uuid;
begin
  select id into v_actor from users where role='admin' limit 1;
  select u.id,u.email into target,target_email from users u
  where u.portal_access_scope is distinct from 'guest_placeholder' and u.email is not null
    and exists(select 1 from students s where s.id=u.id)
    and not exists(select 1 from casual_contacts c where lower(btrim(c.email))=lower(btrim(u.email)))
  order by u.id limit 1;
  select c.id,b.id into contact_id,booking_id from casual_contacts c join bookings b on b.casual_contact_id=c.id
  where c.promoted_to_user_id is null and b.is_guest_booking
    and exists(select 1 from flight_logs f where f.booking_id=b.id)
    and not exists(select 1 from scholarship_registrations r where r.ground_booking_id=b.id or r.flight_booking_id=b.id)
  order by b.created_at limit 1;
  if target is null or contact_id is null then raise exception 'Required rollback test fixture not found'; end if;
  update casual_contacts set email=lower(btrim(target_email)) where id=contact_id;
  select count(*) into expected from bookings where casual_contact_id=contact_id and is_guest_booking;
  select jsonb_build_array(start_time,end_time,aircraft_id,instructor_id) into original_times from bookings where id=booking_id;
  result:=merge_guest_history_for_new_profile(target,v_actor);
  if (result->>'bookingCount')::integer<>expected then raise exception 'Not all guest bookings transferred: %',result; end if;
  if exists(select 1 from bookings where casual_contact_id=contact_id and (is_guest_booking or student_id<>target)) then raise exception 'Booking identity not transferred'; end if;
  if exists(select 1 from flight_logs f join bookings b on b.id=f.booking_id where b.casual_contact_id=contact_id and f.student_id<>target) then raise exception 'Log identity not transferred'; end if;
  if (select jsonb_build_array(start_time,end_time,aircraft_id,instructor_id) from bookings where id=booking_id)<>original_times then raise exception 'Booking details changed'; end if;
  if not exists(select 1 from casual_contact_events where casual_contact_id=contact_id and target_user_id=target and actor_id=v_actor and event_type='promoted') then raise exception 'Audit missing'; end if;
  result:=merge_guest_history_for_new_profile(target,v_actor);
  if (result->>'contactCount')::integer<>0 then raise exception 'Retry duplicated transfer'; end if;
  perform set_config('request.jwt.claim.role','authenticated',true);
  begin
    perform merge_guest_history_for_new_profile(target,v_actor);
    raise exception 'Client merge was incorrectly allowed';
  exception when others then if sqlerrm<>'Portal service required' then raise; end if; end;
end;
$test$;
select 'PASS: normalised email, full booking/log transfer, unchanged flight details, audit, idempotent retry and service-only enforcement' result;
rollback;
