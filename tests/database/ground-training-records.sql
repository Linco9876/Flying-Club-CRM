-- Disposable empty database only; fixtures are rolled back.
\set ON_ERROR_STOP on
begin;
create schema private;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create function private.assert_function_permission_manifest() returns void language sql as $$select$$;
create table public.user_roles(user_id uuid,role text);
create function public.current_user_has_staff_role() returns boolean language sql stable as $$select exists(select 1 from user_roles where user_id=auth.uid() and role in ('instructor','admin','cfi'))$$;
create function public.current_user_is_cfi() returns boolean language sql stable as $$select exists(select 1 from user_roles where user_id=auth.uid() and role='cfi')$$;
create table public.ground_session_logs(id uuid primary key,student_id uuid,instructor_id uuid,booking_id uuid,start_time timestamptz,end_time timestamptz);
create table public.training_lessons(id uuid primary key,course_id uuid,stage text,is_flight_test boolean);
create table public.training_records(id uuid primary key,student_id uuid,instructor_id uuid,booking_id uuid,lesson_id uuid,course_id uuid,flight_log_id uuid,dual_time_min integer,solo_time_min integer,aircraft_id uuid,is_flight_review boolean,student_ack boolean);
\ir ../../supabase/migrations/20260913110000_link_ground_training_records.sql
insert into user_roles values ('00000000-0000-0000-0000-000000000001','instructor'),('00000000-0000-0000-0000-000000000003','instructor');
insert into ground_session_logs(id,student_id,instructor_id,start_time,end_time) values ('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000001','2026-09-13 00:00Z','2026-09-13 00:40Z');
insert into training_lessons values ('00000000-0000-0000-0000-000000000020','00000000-0000-0000-0000-000000000030','ground',false),('00000000-0000-0000-0000-000000000021','00000000-0000-0000-0000-000000000030','flight',false);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
insert into training_records(id,student_id,instructor_id,lesson_id,course_id,ground_session_log_id,ground_time_min) values ('00000000-0000-0000-0000-000000000040','00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000020','00000000-0000-0000-0000-000000000030','00000000-0000-0000-0000-000000000010',45);
do $$begin
 if (select ground_time_min from training_records) <> 40 then raise exception 'Must use actual ground time'; end if;
 begin update training_records set student_id='00000000-0000-0000-0000-000000000003'; raise exception 'Mismatch accepted'; exception when raise_exception then if sqlerrm='Mismatch accepted' then raise; end if; end;
 begin update training_records set lesson_id='00000000-0000-0000-0000-000000000021'; raise exception 'Flight lesson accepted'; exception when raise_exception then if sqlerrm='Flight lesson accepted' then raise; end if; end;
 begin update training_records set dual_time_min=10; raise exception 'Flight time accepted'; exception when check_violation then null; end;
 begin insert into training_records select '00000000-0000-0000-0000-000000000041',student_id,instructor_id,booking_id,lesson_id,course_id,flight_log_id,dual_time_min,solo_time_min,aircraft_id,is_flight_review,student_ack,ground_session_log_id,ground_time_min from training_records; raise exception 'Duplicate accepted'; exception when unique_violation then null; end;
end$$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',true);
do $$begin
 begin update training_records set ground_time_min=45; raise exception 'Other instructor accepted'; exception when insufficient_privilege then null; end;
end$$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
update training_records set student_ack=true;
do $$begin if not (select student_ack from training_records) then raise exception 'Acknowledgement failed'; end if; end$$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
update ground_session_logs set training_record_status='recorded';
delete from training_records;
do $$begin if (select training_record_status from ground_session_logs)<>'pending' then raise exception 'Queue was not restored'; end if; end$$;
rollback;
