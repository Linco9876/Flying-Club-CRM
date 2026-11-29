alter table public.ground_session_logs
  add column training_record_status text not null default 'pending'
    check (training_record_status in ('pending','dismissed','recorded'));

alter table public.training_records
  add column ground_session_log_id uuid references public.ground_session_logs(id) on delete restrict,
  add column ground_time_min integer not null default 0 check (ground_time_min >= 0),
  add constraint ground_record_has_no_flight_time check (
    ground_session_log_id is null or (
      flight_log_id is null and coalesce(dual_time_min,0)=0 and coalesce(solo_time_min,0)=0
      and aircraft_id is null and not coalesce(is_flight_review,false)
    )
  );
create unique index training_records_one_per_ground_log on public.training_records(ground_session_log_id)
  where ground_session_log_id is not null;
create index ground_logs_outstanding_records on public.ground_session_logs(instructor_id,start_time)
  where training_record_status='pending';

create or replace function private.validate_ground_training_record()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare session public.ground_session_logs%rowtype; link_changed boolean;
begin
  if new.ground_session_log_id is null then return new; end if;
  select * into session from public.ground_session_logs where id=new.ground_session_log_id for share;
  if not found then raise exception 'Ground session log not found'; end if;
  link_changed := tg_op='INSERT';
  if tg_op='UPDATE' then
    link_changed := (new.ground_session_log_id,new.student_id,new.instructor_id,new.booking_id,new.lesson_id,new.course_id,new.ground_time_min)
      is distinct from (old.ground_session_log_id,old.student_id,old.instructor_id,old.booking_id,old.lesson_id,old.course_id,old.ground_time_min);
  end if;
  -- Preserve the recorded session snapshot during acknowledgement and comment edits.
  if not link_changed then return new; end if;
  if link_changed and auth.uid() is not null and not (
    public.current_user_has_staff_role() and (
      auth.uid()=session.instructor_id or public.current_user_is_cfi()
      or exists(select 1 from public.user_roles where user_id=auth.uid() and role='admin')
    )
  ) then raise exception 'Only the ground instructor or an administrator/CFI can attach this record' using errcode='42501'; end if;
  if new.student_id is distinct from session.student_id or new.instructor_id is distinct from session.instructor_id
    or new.booking_id is distinct from session.booking_id then
    raise exception 'Ground lesson record must match the logged student, instructor and booking';
  end if;
  if not exists(select 1 from public.training_lessons l where l.id=new.lesson_id and l.course_id=new.course_id
    and l.stage='ground' and not l.is_flight_test) then
    raise exception 'Select a ground lesson from the chosen course';
  end if;
  if link_changed then
    new.ground_time_min:=greatest(0,round(extract(epoch from(session.end_time-session.start_time))/60))::integer;
  end if;
  return new;
end $$;
revoke all on function private.validate_ground_training_record() from public,anon,authenticated,service_role;
create trigger validate_ground_training_record before insert or update on public.training_records
for each row execute function private.validate_ground_training_record();

-- Deleting or detaching a record makes the session available for recording again.
create or replace function private.restore_ground_record_queue()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if old.ground_session_log_id is not null and not exists(
    select 1 from public.training_records where ground_session_log_id=old.ground_session_log_id
  ) then
    update public.ground_session_logs set training_record_status='pending' where id=old.ground_session_log_id;
  end if;
  return null;
end $$;
revoke all on function private.restore_ground_record_queue() from public,anon,authenticated,service_role;
create trigger restore_ground_record_queue after delete or update of ground_session_log_id on public.training_records
for each row execute function private.restore_ground_record_queue();

comment on column public.training_records.ground_time_min is 'Actual logged ground-session minutes, separate from flight hours and rounded billing duration.';
select private.assert_function_permission_manifest();
