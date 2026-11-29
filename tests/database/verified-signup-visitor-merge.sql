begin;
set local session_replication_role=replica;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
do $$
declare u uuid:=gen_random_uuid(); g uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); f uuid:=gen_random_uuid(); r uuid:=gen_random_uuid(); x uuid:=gen_random_uuid(); v_email text; result jsonb; refused boolean:=false;
begin
 v_email:='merge-test-'||u||'@example.invalid';
 insert into auth.users(id,email,raw_user_meta_data) values(u,upper(v_email),'{"name":"Rollback merge test"}');
 insert into auth.users(id,email,raw_user_meta_data) values(g,'guest-'||g||'@example.invalid','{"name":"Rollback visitor placeholder"}');
 insert into public.users(id,email,name,role,portal_access_scope) values(u,upper(v_email),'Rollback merge test','student','full'),(g,'guest-'||g||'@example.invalid','Rollback visitor placeholder','student','guest_placeholder');
 insert into public.students(id) values(u),(g);
 insert into public.casual_contacts(id,name,email,phone,xero_contact_id) values(c,'Rollback visitor',v_email,'0400000000',x);
 begin perform public.merge_verified_portal_guest_history(u); exception when others then refused:=true; end;
 if not refused then raise exception 'Unverified email was allowed to claim visitor data'; end if;
 update auth.users set email_confirmed_at=now() where id=u;
 -- Seed isolated flight history without scheduling, billing or notification hooks.
 insert into public.bookings(id,student_id,start_time,end_time,payment_type,is_guest_booking,guest_name,guest_email,casual_contact_id,booking_purpose)
 values(b,g,'2023-01-01 10:00+11','2023-01-01 11:00+11','payg',true,'Rollback visitor',v_email,c,'trial_flight');
 insert into public.flight_logs(id,booking_id,student_id) values(f,b,g);
 insert into public.training_records(id,booking_id,student_id,instructor_id,date,comments) values(r,b,g,u,'2023-01-01','Preserve this debrief');
 result:=public.merge_verified_portal_guest_history(u);
 if (result->>'bookingCount')::int<>1 or (result->>'flightLogCount')::int<>1 then raise exception 'Missing transferred history: %',result; end if;
 if not exists(select 1 from public.bookings where id=b and student_id=u and not is_guest_booking) then raise exception 'Booking not merged'; end if;
 if not exists(select 1 from public.training_records where id=r and student_id=u and comments='Preserve this debrief') then raise exception 'Training record lost'; end if;
 if not exists(select 1 from public.users where id=u and xero_contact_id=x::text and phone='0400000000') then raise exception 'Contact details lost'; end if;
 if not exists(select 1 from public.casual_contact_events where casual_contact_id=c and target_user_id=u) then raise exception 'Missing merge audit'; end if;
 result:=public.merge_verified_portal_guest_history(u);
 if (result->>'contactCount')::int<>0 then raise exception 'Merge not idempotent'; end if;
 if has_function_privilege('authenticated','public.merge_verified_portal_guest_history(uuid)','execute') then raise exception 'Client could choose another target'; end if;
end $$;
select 'PASS: verified email required; case-insensitive match; booking, flight and training history preserved; contact and Xero link preserved; audit retained; repeat safe. All fixtures rolled back.' result;
rollback;

