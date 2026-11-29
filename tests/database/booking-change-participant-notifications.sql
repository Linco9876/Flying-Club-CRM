
begin;
update public.notification_settings set in_app_notifications_enabled=true,booking_change_notification_enabled=true;
create temp table booking_change_fixture as select * from public.bookings where false;
create trigger participant after update on booking_change_fixture for each row execute function public.notify_booking_participants();
create trigger duty after update on booking_change_fixture for each row execute function public.record_booking_duty_and_supervision();
do $test$
declare b public.bookings; ids uuid[]; actor uuid; expected integer; actual integer; mode text;
begin
 select array_agg(id) into ids from (select id from public.users limit 7) u;
 select * into strict b from public.bookings where recurrence_series_id is null limit 1;
 b.student_id:=ids[1]; b.instructor_id:=ids[2]; b.supervising_instructor_id:=ids[3];
 b.supervision_required:=true; b.duty_assessment:=null; b.status:='confirmed'; b.deleted_at:=null;
 insert into booking_change_fixture select b.*;
 foreach mode in array array['pilot','instructor','supervisor','staff','automated','duplicate','reassign','pilot-reassign','location','private-aircraft','no-op'] loop
   delete from public.notifications where booking_id=b.id;
   alter table booking_change_fixture disable trigger user;
   update booking_change_fixture set student_id=ids[1],instructor_id=ids[2],supervising_instructor_id=case when mode='duplicate' then ids[2] else ids[3] end;
   alter table booking_change_fixture enable trigger user;
   actor:=case mode when 'pilot' then ids[1] when 'instructor' then ids[2] when 'supervisor' then ids[3] when 'automated' then null else ids[4] end;
   perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role',case when actor is null then 'service_role' else 'authenticated' end)::text,true);
   if mode='reassign' then update booking_change_fixture set instructor_id=ids[5],supervising_instructor_id=ids[6];
   elsif mode='pilot-reassign' then update booking_change_fixture set student_id=ids[7];
   elsif mode='location' then update booking_change_fixture set location='Changed test location';
   elsif mode='private-aircraft' then update booking_change_fixture set private_aircraft_registration='TEST';
   elsif mode='no-op' then update booking_change_fixture set updated_at=now();
   else update booking_change_fixture set start_time=start_time+interval '1 hour',end_time=end_time+interval '1 hour';
   end if;
   expected:=case when mode in ('pilot','instructor','supervisor','duplicate') then 2 when mode='reassign' then 5 when mode='pilot-reassign' then 4 when mode='no-op' then 0 else 3 end;
   select count(*) into actual from public.notifications where booking_id=b.id;
   if actual<>expected then raise exception '% expected % got %',mode,expected,actual; end if;
   if exists(select 1 from public.notifications where booking_id=b.id and (user_id=actor or metadata->>'notification_kind'<>'booking_change')) then raise exception 'Wrong recipient/kind for %',mode; end if;
 end loop;
end $test$;
select 'PASS: actor exclusion, all three roles, old/new assignments, deduplication, automated edits, location/private aircraft changes and no-op saves' result;
rollback;

