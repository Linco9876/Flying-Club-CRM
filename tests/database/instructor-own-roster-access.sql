begin;
select set_config('request.jwt.claims','{"sub":"8fb456ce-6563-4f87-9fe4-fe34a57c5c78","role":"authenticated","aal":"aal2"}',true);
select set_config('request.jwt.claim.sub','8fb456ce-6563-4f87-9fe4-fe34a57c5c78',true);
set local role authenticated;
do $$
declare affected int; absence uuid; change_id uuid;
begin
 update instructor_weekly_schedules set is_available=is_available where user_id=auth.uid();
 get diagnostics affected=row_count;
 if affected=0 then raise exception 'Own weekly roster could not be updated'; end if;
 update instructor_weekly_schedules set is_available=is_available where user_id<>auth.uid();
 get diagnostics affected=row_count;
 if affected<>0 then raise exception 'Another instructor roster was editable'; end if;
 insert into instructor_absences(user_id,instructor_id,start_date,end_date,reason)
 values(auth.uid(),auth.uid(),'2041-01-01','2041-01-01','Rollback permission test') returning id into absence;
 update instructor_absences set reason='Rollback own absence edit' where id=absence;
 delete from instructor_absences where id=absence;
 insert into instructor_schedule_changes(user_id,instructor_id,change_date,effective_from,day_of_week,start_time,end_time,is_available)
 values(auth.uid(),auth.uid(),'2041-01-02','2041-01-02',2,'08:00','12:00',true) returning id into change_id;
 update instructor_schedule_changes set end_time='13:00' where id=change_id;
 delete from instructor_schedule_changes where id=change_id;
 begin
 insert into instructor_absences(user_id,instructor_id,start_date,end_date,reason)
 values('f0b05234-4be9-4791-86be-25a288fb54c3','f0b05234-4be9-4791-86be-25a288fb54c3','2041-01-01','2041-01-01','Must fail');
 raise exception 'Other instructor absence allowed';
 exception when insufficient_privilege then null; end;
end;
$$;
select 'PASS: own weekly roster, absence and future schedule changes; other instructor edits blocked' result;
rollback;
