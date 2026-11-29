begin;
select set_config('request.jwt.claim.sub','f0b05234-4be9-4791-86be-25a288fb54c3',true);
select set_config('request.jwt.claims','{"sub":"f0b05234-4be9-4791-86be-25a288fb54c3","role":"service_role","aal":"aal2"}',true);
do $test$
declare rid uuid; rec public.training_records; original text := E'Good handling.\n\nPractise trimming.\n\nLegacy lesson: Circuits\n\nGoboko: source detail'; n int;
begin
insert into training_records(student_id,instructor_id,date,course_id,lesson_id,dual_time_min,solo_time_min,comments,record_origin,status,source_reference,source_organisation,source_instructor_name)
select student_id,instructor_id,date,course_id,lesson_id,60,0,original,'csv_import','locked','Goboko 1889508','Test source','Historical instructor'
from training_records where id='ece652fc-c41e-43c6-bfd4-0ce32cf8e4fa'
returning id into rid;
select * into strict rec from training_records where id=rid;
if rec.comments<>E'Good handling.\n\nPractise trimming.' then raise exception 'Debrief not preserved'; end if;
if not exists(select 1 from jsonb_array_elements(rec.audit_log) a where a->'changes'->>'originalComments'=original and a->'changes'->>'sourceReference'='Goboko 1889508') then raise exception 'Source audit missing'; end if;
update training_records set goboko_booking_id=1889508 where id=rid;
select * into strict rec from training_records where id=rid;
if rec.goboko_booking_id<>1889508 or not exists(select 1 from jsonb_array_elements(rec.audit_log) a where a->'changes'->>'gobokoBookingId'='1889508') then raise exception 'Goboko audit missing'; end if;
n:=jsonb_array_length(rec.audit_log);
update training_records set comments=comments where id=rid;
select * into strict rec from training_records where id=rid;
if jsonb_array_length(rec.audit_log)<>n then raise exception 'No-op adds audit noise'; end if;
if private.clean_imported_lesson_comments('Discussed the importance of source information in weather briefings.')<>'Discussed the importance of source information in weather briefings.' then raise exception 'Ordinary prose changed'; end if;
if private.clean_imported_lesson_comments(E'Refer to paper record.\n\nIndividual Goboko entry replacing summary.\n\nGoboko source: {}')<>'Refer to paper record.' then raise exception 'Paper reference lost'; end if;
end $test$;
select 'Import cleanup, preserved prose, full source audit, Goboko link audit and idempotency passed' result;
rollback;
