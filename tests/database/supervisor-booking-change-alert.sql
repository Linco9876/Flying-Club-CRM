begin;
-- Use a temporary copy so no real booking is moved. Notification inserts and
-- any transactional push queue entries are rolled back.
create temporary table supervisor_change_fixture (like public.bookings including defaults);
insert into supervisor_change_fixture select * from public.bookings where supervising_instructor_id is not null and instructor_id is distinct from supervising_instructor_id and deleted_at is null limit 1;
create trigger fixture_notice after update on supervisor_change_fixture for each row execute function private.notify_supervisor_booking_change();
do $$
declare b record; n integer;
begin
 select * into b from supervisor_change_fixture;
 if b.id is null then raise exception 'Supervised fixture missing'; end if;
 select count(*) into n from notifications where booking_id=b.id and metadata->>'notification_kind'='supervised_booking_change';
 perform set_config('request.jwt.claims',jsonb_build_object('sub',b.supervising_instructor_id,'role','authenticated')::text,true);
 update supervisor_change_fixture set start_time=start_time+interval '15 minutes',end_time=end_time+interval '15 minutes';
 if (select count(*) from notifications where booking_id=b.id and metadata->>'notification_kind'='supervised_booking_change')<>n then raise exception 'Self notification'; end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',b.instructor_id,'role','authenticated')::text,true);
 update supervisor_change_fixture set start_time=start_time+interval '15 minutes',end_time=end_time+interval '15 minutes';
 if (select count(*) from notifications where booking_id=b.id and metadata->>'notification_kind'='supervised_booking_change')<>n+1 then raise exception 'Missing changed-time notification'; end if;
 if not exists(select 1 from notifications where booking_id=b.id and metadata->>'notification_kind'='supervised_booking_change' and message like '%Time:%→%' and user_id=b.supervising_instructor_id) then raise exception 'Missing change detail'; end if;
 update supervisor_change_fixture set notes='No alert for internal note',updated_at=now();
 if (select count(*) from notifications where booking_id=b.id and metadata->>'notification_kind'='supervised_booking_change')<>n+1 then raise exception 'Noisy note notification'; end if;
 update supervisor_change_fixture set status='cancelled';
 if (select count(*) from notifications where booking_id=b.id and metadata->>'notification_kind'='supervised_booking_change')<>n+2 then raise exception 'Missing cancellation notification'; end if;
 update supervisor_change_fixture set supervising_instructor_id=null;
 if (select count(*) from notifications where booking_id=b.id and metadata->>'notification_kind'='supervised_booking_change')<>n+2 then raise exception 'Duplicated reassignment notification'; end if;
end $$;
rollback;
