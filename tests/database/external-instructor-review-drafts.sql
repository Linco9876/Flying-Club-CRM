begin;
select set_config('request.jwt.claim.sub','6234396e-32da-47c0-a425-94739560b2e2',true);
select set_config('request.jwt.claims','{"sub":"6234396e-32da-47c0-a425-94739560b2e2","role":"authenticated","aal":"aal2"}',true);
set local role authenticated;
do $t$
declare candidate uuid:='d0647088-73c3-48e3-853f-9921946dbd18'; course uuid; draft uuid; level text; failed boolean;
begin
select id into strict course from public.instructor_compliance_courses where is_active and check_type='renewal' limit 1;
if exists(select 1 from public.user_roles where user_id=candidate and role in ('instructor','senior_instructor')) then raise exception 'Test candidate has a club role'; end if;
insert into public.instructor_compliance_records(course_id,candidate_instructor_id,examiner_cfi_id,check_type,instructor_level,check_date,status,outcome,checklist)
values(course,candidate,auth.uid(),'renewal','senior_instructor',current_date,'draft','not_assessed','[]') returning id,instructor_level into draft,level;
if level<>'senior_instructor' then raise exception 'External level lost'; end if;
update public.instructor_compliance_records set cfi_comments='Rollback-only draft test' where id=draft;
insert into storage.objects(bucket_id,name,owner_id) values('instructor-compliance-forms',candidate::text||'/rollback-test-'||gen_random_uuid()||'.pdf',auth.uid()::text);
failed:=false;
begin update public.instructor_compliance_records set flight_log_id='5bda31ce-5c54-4e3f-ac54-640a0006df0f' where id=draft;
exception when others then failed:=sqlerrm like '%linked flight must belong%'; end;
if not failed then raise exception 'Mismatched flight permitted'; end if;
if exists(select 1 from public.user_roles where user_id=candidate and role in ('instructor','senior_instructor')) then raise exception 'Candidate gained a club role'; end if;
end $t$;
reset role;
select 'PASS: Linda can create/update an external-instructor draft and upload evidence without changing roles; mismatched flight rejected' result;
rollback;
