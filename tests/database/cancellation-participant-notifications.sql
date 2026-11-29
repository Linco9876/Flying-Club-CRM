begin;

update public.notification_settings set in_app_notifications_enabled=true,cancellation_notification_enabled=true,booking_change_notification_enabled=false;
create temp table cancellation_notification_fixture as select * from public.bookings where false;
create trigger participants after update on cancellation_notification_fixture for each row execute function public.notify_booking_participants();
create trigger supervisor after update on cancellation_notification_fixture for each row execute function private.notify_supervisor_booking_change();
do $test$
declare b public.bookings; ids uuid[]; actor uuid; expected integer; actual integer; mode text;
begin
 select array_agg(id) into ids from (select id from public.users limit 4) u;
 if cardinality(ids)<4 then raise exception 'Need four fixture users'; end if;
 select * into strict b from public.bookings where recurrence_series_id is null limit 1;
 b.student_id:=ids[1]; b.instructor_id:=ids[2]; b.supervising_instructor_id:=ids[3];
 b.status:='confirmed'; b.deleted_at:=null; b.cancelled_by:=null;
 insert into cancellation_notification_fixture select b.*;
 foreach mode in array array['pilot','instructor','supervisor','staff','service','duplicate','clear-supervisor','no-show'] loop
   delete from public.notifications where booking_id=b.id;
   alter table cancellation_notification_fixture disable trigger user;
   update cancellation_notification_fixture set status='confirmed',deleted_at=null,cancelled_by=null,supervising_instructor_id=case when mode='duplicate' then ids[2] else ids[3] end;
   alter table cancellation_notification_fixture enable trigger user;
   actor:=case mode when 'pilot' then ids[1] when 'instructor' then ids[2] when 'supervisor' then ids[3] when 'service' then null else ids[4] end;
   perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role',case when actor is null then 'service_role' else 'authenticated' end)::text,true);
   update cancellation_notification_fixture set status=case when mode='no-show' then 'no-show' else 'cancelled' end,
     deleted_at=case when mode='no-show' then null else now() end,
     cancelled_by=coalesce(actor,ids[1]),
     supervising_instructor_id=case when mode='clear-supervisor' then null else supervising_instructor_id end;
   expected:=case when mode in ('pilot','instructor','supervisor','service','duplicate') then 2 else 3 end;
   select count(*) into actual from public.notifications where booking_id=b.id;
   if actual<>expected then raise exception '% expected % got %',mode,expected,actual; end if;
   if exists(select 1 from public.notifications where booking_id=b.id and (user_id=coalesce(actor,ids[1]) or metadata->>'notification_kind'<>'booking_cancellation')) then raise exception 'Wrong recipient or kind for %',mode; end if;
 end loop;
end $test$;
select 'PASS: pilot, instructor, supervisor, staff, service actor; deduplication; cleared supervisor; no-show; cancellation independent of change alerts' result;

rollback;
