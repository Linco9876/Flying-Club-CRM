begin;
create temp table change_fixture as select * from public.bookings where false;
create trigger approval before update on change_fixture for each row
execute function private.require_booking_change_reapproval();
create temp table notification_fixture as select * from public.bookings where false;
create trigger approval_notification after update on notification_fixture for each row
execute function private.notify_booking_change_reapproval();
create temp table conflict_fixture as select * from public.bookings where false;
create trigger conflicts before insert on conflict_fixture for each row
execute function public.apply_booking_conflict_policy();

-- Seed only a rollback fixture; bypass unrelated booking side effects.
set local session_replication_role=replica;
insert into change_fixture
select b.* from public.bookings b join public.users u on u.id=b.student_id
where u.role='student' and b.instructor_id is not null
and not exists(select 1 from public.user_roles r where r.user_id=u.id and r.role in ('admin','cfi','instructor','senior_instructor'))
limit 1;
update change_fixture set id=gen_random_uuid(),status='confirmed',deleted_at=null,
  start_time='2095-01-01 00:00+00',end_time='2095-01-01 01:00+00',has_conflict=false,
  recurrence_series_id=null,recurrence_occurrence_index=null;
insert into public.bookings select * from change_fixture;
insert into notification_fixture select * from change_fixture;
insert into public.notifications(user_id,type,title,message,booking_id,is_read)
select instructor_id,'booking_approval','Old request','Rollback fixture',id,false from change_fixture;
set local session_replication_role=origin;

do $$
declare student uuid; b public.bookings%rowtype; failed boolean:=false;
begin
  select student_id into strict student from change_fixture;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',student,'role','authenticated','aal','aal1')::text,true);
  if public.current_user_has_staff_role() then raise exception 'Fixture must not be staff'; end if;
  update change_fixture set notes='Notes only';
  if (select status from change_fixture)<>'confirmed' then raise exception 'Notes triggered approval'; end if;
  update change_fixture set start_time=start_time+interval '1 day',end_time=end_time+interval '1 day';
  if (select status from change_fixture)<>'pending_approval' then raise exception 'Date change not pending'; end if;
  begin update change_fixture set status='confirmed'; exception when others then failed:=true; end;
  if not failed then raise exception 'Student self-approved'; end if;
  failed:=false;
  begin update change_fixture set instructor_id=null; exception when others then failed:=true; end;
  if not failed then raise exception 'Student removed instructor to bypass approval'; end if;
  perform set_config('request.jwt.claims','{"sub":"f0b05234-4be9-4791-86be-25a288fb54c3","role":"authenticated","aal":"aal2"}',true);
  update change_fixture set status='confirmed',start_time=start_time+interval '1 hour',end_time=end_time+interval '1 hour';
  if (select status from change_fixture)<>'confirmed' then raise exception 'Staff change wrongly pending'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',student,'role','authenticated','aal','aal1')::text,true);
  update change_fixture set end_time=end_time+interval '15 minutes';
  if (select status from change_fixture)<>'pending_approval' then raise exception 'Duration change not pending'; end if;
  perform set_config('request.jwt.claims','{"sub":"f0b05234-4be9-4791-86be-25a288fb54c3","role":"authenticated","aal":"aal2"}',true);
  update change_fixture set status='confirmed';
  perform set_config('request.jwt.claims',jsonb_build_object('sub',student,'role','authenticated','aal','aal1')::text,true);
  update change_fixture set instructor_id=(select id from public.users where role in ('instructor','senior_instructor') and id<>(select instructor_id from change_fixture) limit 1);
  if (select status from change_fixture)<>'pending_approval' then raise exception 'Instructor change not pending'; end if;
  update change_fixture set status='cancelled',deleted_at=now();
  failed:=false;
  begin
    update change_fixture set status='confirmed',deleted_at=null,instructor_id=null;
  exception when raise_exception then
    if sqlerrm not like 'Ask your instructor%' then raise; end if;
    failed:=true;
  end;
  if not failed then raise exception 'Student removed instructor while reinstating'; end if;
  perform set_config('request.jwt.claims','{"sub":"f0b05234-4be9-4791-86be-25a288fb54c3","role":"authenticated","aal":"aal2"}',true);
  update change_fixture set status='confirmed',deleted_at=null,end_time=end_time+interval '15 minutes';
  if (select status from change_fixture)<>'confirmed' then raise exception 'Staff reinstatement wrongly pending'; end if;
  update change_fixture set status='cancelled',deleted_at=now();
  perform set_config('request.jwt.claims',jsonb_build_object('sub',student,'role','authenticated','aal','aal1')::text,true);
  update change_fixture set status='confirmed',deleted_at=null,end_time=end_time+interval '15 minutes';
  if (select status from change_fixture)<>'pending_approval' then raise exception 'Edited reinstatement not pending'; end if;
end $$;

-- Mirror the tested result into the isolated real row for the notification RPC.
set local session_replication_role=replica;
update public.bookings b set status=f.status,start_time=f.start_time,end_time=f.end_time,instructor_id=f.instructor_id
from change_fixture f where b.id=f.id;
set local session_replication_role=origin;
update notification_fixture set status='cancelled',deleted_at=now();
update notification_fixture n set status=f.status,deleted_at=f.deleted_at,start_time=f.start_time,end_time=f.end_time,instructor_id=f.instructor_id
from change_fixture f where n.id=f.id;
do $$
declare b public.bookings%rowtype; c public.bookings%rowtype; n integer;
begin
  select * into strict b from change_fixture;
  select count(*) into n from public.notifications where booking_id=b.id and user_id=b.instructor_id
    and type='booking_approval' and not is_read;
  if n<>1 then raise exception 'New instructor needs exactly one approval notification: %',n; end if;
  if exists(select 1 from public.notifications where booking_id=b.id and title='Old request' and not is_read) then
    raise exception 'Previous instructor request not retired'; end if;
  update notification_fixture set notes='Harmless retry';
  select count(*) into n from public.notifications where booking_id=b.id and user_id=b.instructor_id
    and type='booking_approval' and not is_read;
  if n<>1 then raise exception 'Notes duplicated approval notification'; end if;
  c:=b; c.id:=gen_random_uuid(); c.status:='confirmed';
  -- Either block policy rejects the competing booking, or waitlist policy marks it.
  begin
    insert into conflict_fixture select c.*;
    if not (select has_conflict from conflict_fixture) then raise exception 'Pending slot not reserved'; end if;
  exception when others then
    if sqlerrm not like '%conflicts with an existing%' then raise; end if;
  end;
end $$;
select 'PASS: date/time/instructor changes, notes, edited reinstatement, staff approval, self-approval prevention, notification and reserved slot' as result;
rollback;
