\set ON_ERROR_STOP on
begin;
create schema private;
create schema auth;
create function auth.role() returns text language sql as $$select current_setting('test.role',true)$$;
create function private.assert_function_permission_manifest() returns void language sql as $$select$$;
create table users(id uuid primary key,xero_contact_id text,xero_contact_name text,xero_contact_email text,xero_contact_linked_at timestamptz);
create table casual_contacts(id uuid primary key,status text,promoted_to_user_id uuid,promoted_at timestamptz,updated_at timestamptz,xero_contact_id text,xero_contact_name text,xero_contact_email text,xero_contact_linked_at timestamptz);
create table bookings(id uuid primary key,student_id uuid,is_guest_booking boolean,casual_contact_id uuid,start_time timestamptz,end_time timestamptz,instructor_id uuid,aircraft_id uuid,deleted_at timestamptz,guest_email text,guest_name text,guest_phone text,status text);
create table scholarship_registrations(id uuid primary key,status text,ground_booking_id uuid,flight_booking_id uuid);
create table flight_logs(id uuid primary key,booking_id uuid,student_id uuid,training_record_status text default 'pending',training_record_overdue_email_sent_at timestamptz,updated_at timestamptz);
create table training_records(id uuid primary key,booking_id uuid,student_id uuid,flight_log_id uuid,ground_session_log_id uuid);
create table flight_review_records(id uuid primary key,booking_id uuid,flight_log_id uuid,source_training_record_id uuid,candidate_id uuid,status text);
create table trial_flight_vouchers(booked_booking_id uuid,redeemed_by_user_id uuid,redeemed_at timestamptz,status text,updated_at timestamptz);
create table student_matrix_assessments(training_record_id uuid,student_id uuid);
create table training_deficiencies(student_id uuid,source_training_record_id uuid,resolution_training_record_id uuid);
create table flight_review_attachments(review_record_id uuid,candidate_id uuid);
create table account_transactions(user_id uuid,type text,flight_log_id uuid);
create table notifications(user_id uuid,booking_id uuid);
create table casual_contact_events(casual_contact_id uuid,event_type text,booking_id uuid,target_user_id uuid,actor_id uuid,details jsonb);
\ir ../../supabase/migrations/20261006020000_allow_scholarship_profile_promotion.sql
\ir ../../supabase/migrations/20261014110000_restore_guest_training_records_on_promotion.sql
create trigger aaa_protect_scholarship_booking_pair before update or delete on bookings for each row execute function private.protect_scholarship_booking_pair();
do $$
declare
 target uuid:=gen_random_uuid(); contact uuid:=gen_random_uuid(); guest uuid:=gen_random_uuid();
 ground uuid:=gen_random_uuid(); flight uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); reg uuid:=gen_random_uuid();
 result jsonb; before_rows jsonb; logged uuid:=gen_random_uuid();
begin
 insert into users(id) values(target);
 insert into casual_contacts(id,status) values(contact,'active');
 insert into bookings(id,student_id,is_guest_booking,casual_contact_id,status,start_time,end_time,guest_name)
 select id,guest,true,contact,'confirmed',now(),now()+interval '1 hour','Test applicant' from unnest(array[ground,flight,other]) id;
 insert into scholarship_registrations values(reg,'confirmed',ground,flight);
 insert into flight_logs(id,booking_id,student_id,training_record_overdue_email_sent_at)
 values(logged,flight,guest,now());
 if (select training_record_status from flight_logs where id=logged)<>'dismissed' then raise exception 'FAIL: guest not automatically dismissed'; end if;
 insert into training_records(id,booking_id,student_id) values(gen_random_uuid(),ground,guest);
 select jsonb_agg(to_jsonb(b)-'student_id'-'is_guest_booking' order by id) into before_rows from bookings b;
 perform set_config('test.role','service_role',true);
 begin
   update bookings set student_id=target,is_guest_booking=false where id=ground;
   raise exception 'FAIL: unscoped promotion accepted';
 exception when others then if sqlerrm not like 'Manage this paired%' then raise; end if; end;
 -- Even with a forged scope, browser users cannot bypass the pair guard.
 perform set_config('bfc.casual_promotion',jsonb_build_object('booking_ids',array[ground,flight],'target_user_id',target)::text,true);
 perform set_config('test.role','authenticated',true);
 begin
   update bookings set student_id=target,is_guest_booking=false where id=ground;
   raise exception 'FAIL: browser bypass accepted';
 exception when others then if sqlerrm not like 'Manage this paired%' then raise; end if; end;
 perform set_config('test.role','service_role',true);
 begin
   update bookings set student_id=target,is_guest_booking=false,start_time=start_time+interval '1 hour' where id=ground;
   raise exception 'FAIL: schedule changed during promotion';
 exception when others then if sqlerrm not like 'Manage this paired%' then raise; end if; end;
 perform set_config('bfc.casual_promotion','',true);
 result:=promote_casual_contact_history(ground,target,false,null);
 if (result->>'bookingCount')::int<>2 then raise exception 'FAIL: pair not linked together'; end if;
 if (select count(*) from bookings where student_id=target and not is_guest_booking)<>2 then raise exception 'FAIL: wrong bookings transferred'; end if;
 if (select student_id from bookings where id=other)<>guest then raise exception 'FAIL: unrelated visit moved'; end if;
 if exists(select 1 from flight_logs where student_id<>target) or exists(select 1 from training_records where student_id<>target) then raise exception 'FAIL: child history not moved'; end if;
 if (select promoted_to_user_id from casual_contacts where id=contact) is not null then raise exception 'FAIL: single visit promoted whole contact'; end if;
 if not exists(select 1 from flight_logs where id=logged and student_id=target and training_record_status='pending' and training_record_overdue_email_sent_at is null) then raise exception 'FAIL: promoted flight not restored'; end if;
 if current_setting('bfc.casual_promotion',true)<>'' then raise exception 'FAIL: scope leaked'; end if;
 if before_rows is distinct from (select jsonb_agg(to_jsonb(b)-'student_id'-'is_guest_booking' order by id) from bookings b) then raise exception 'FAIL: booking details changed'; end if;
 begin
   update bookings set start_time=start_time+interval '1 hour' where id=flight;
   raise exception 'FAIL: schedule protection removed';
 exception when others then if sqlerrm not like 'Manage this paired%' then raise; end if; end;
 begin
   delete from bookings where id=ground;
   raise exception 'FAIL: deletion accepted';
 exception when others then if sqlerrm not like 'Cancel this paired%' then raise; end if; end;
 result:=promote_casual_contact_history(other,target,true,null);
 if (result->>'bookingCount')::int<>1 or (select promoted_to_user_id from casual_contacts where id=contact)<>target then raise exception 'FAIL: ordinary contact promotion regressed'; end if;
 if (select count(*) from casual_contact_events)<>2 then raise exception 'FAIL: audit events missing'; end if;
end $$;
-- Protect existing lessons/reviews and manual portal dismissals.
do $$
declare guest uuid:=gen_random_uuid(); target uuid:=gen_random_uuid(); b uuid; f uuid; mode text;
begin
 foreach mode in array array['unrecorded','lesson','review','recorded','cancelled_review'] loop
   b:=gen_random_uuid(); f:=gen_random_uuid();
   insert into bookings(id,student_id,is_guest_booking) values(b,guest,true);
   insert into flight_logs(id,booking_id,student_id,training_record_status)
   values(f,b,guest,case when mode='recorded' then 'recorded' else 'pending' end);
   if mode='lesson' then
     insert into training_records(id,student_id,flight_log_id) values(gen_random_uuid(),guest,f);
   elsif mode in ('review','cancelled_review') then
     insert into flight_review_records(id,flight_log_id,candidate_id,status)
     values(gen_random_uuid(),f,guest,case when mode='review' then 'completed' else 'cancelled' end);
   end if;
   update bookings set student_id=target,is_guest_booking=false where id=b;
   if (select training_record_status from flight_logs where id=f) is distinct from
     (case when mode in ('unrecorded','cancelled_review') then 'pending'
          when mode='recorded' then 'recorded' else 'dismissed' end)
   then raise exception 'FAIL: incorrect queue after promotion for %',mode; end if;
 end loop;
 b:=gen_random_uuid(); f:=gen_random_uuid();
 insert into bookings(id,student_id,is_guest_booking) values(b,target,false);
 insert into flight_logs(id,booking_id,student_id,training_record_status) values(f,b,target,'dismissed');
 update bookings set student_id=target where id=b;
 if (select training_record_status from flight_logs where id=f)<>'dismissed' then raise exception 'FAIL: manual portal dismissal changed'; end if;
end $$;
rollback;
\echo Guest flight queue and scholarship promotion regression checks passed.
