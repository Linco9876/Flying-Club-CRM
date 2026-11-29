-- Run against a database containing a future booking blocked only by duty.
-- Supply booking_id, supervisor_id and cfi_id as psql variables. All changes roll back.
\set ON_ERROR_STOP on
begin;
select set_config('test.supervision_booking', :'booking_id', true),
       set_config('test.supervision_supervisor', :'supervisor_id', true),
       set_config('test.supervision_cfi', :'cfi_id', true);
do $test$
declare
 b public.bookings%rowtype;
 s uuid:=current_setting('test.supervision_supervisor')::uuid;
 cfi uuid:=current_setting('test.supervision_cfi')::uuid;
 result jsonb; detail text; blocked boolean; coverage_start timestamptz; coverage_end timestamptz;
begin
 select * into strict b from bookings where id=current_setting('test.supervision_booking')::uuid;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',b.student_id,'role','authenticated','aal','aal2')::text,true);
 blocked:=false;
 begin
  perform public.assign_booking_supervisor(b.id,s,'Must not be accepted from a student');
 exception when others then
  if sqlerrm not like '%CFI / DCFI authority%' then raise; end if;
  blocked:=true;
 end;
 if not blocked then raise exception 'Non-CFI override succeeded'; end if;

 perform set_config('request.jwt.claims',jsonb_build_object('sub',cfi,'role','authenticated','aal','aal2')::text,true);
 blocked:=false;
 begin
  perform public.assign_booking_supervisor(b.id,s,'   ');
 exception when others then
  get stacked diagnostics detail=pg_exception_detail;
  if detail::jsonb->>'canOverrideDuty' is distinct from 'true' then raise; end if;
  if jsonb_array_length(detail::jsonb->'reasons')=0 then raise exception 'No blocking reason returned'; end if;
  blocked:=true;
 end;
 if not blocked then raise exception 'Blank reason bypassed duty limit'; end if;

 result:=public.assign_booking_supervisor(b.id,s,'Rollback-only regression test');
 if result->>'supervisingInstructorId' is distinct from s::text then raise exception 'Wrong assignment: %',result; end if;
 select covered_start,covered_end into strict coverage_start,coverage_end
 from booking_supervision_commitments where booking_id=b.id and status='accepted'
  and metadata->>'dutyOverrideReason'='Rollback-only regression test'
  and metadata->>'dutyOverrideApprovedBy'=cfi::text;
 if not exists(select 1 from operations_audit_events where entity_id=b.id and metadata->>'dutyOverrideReason'='Rollback-only regression test' and actor_id=cfi) then raise exception 'Missing audit record'; end if;
 if not private.manual_supervisor_available_for_slot(s,b.instructor_id,coverage_start,coverage_end,b.location,'flight',b.id) then raise exception 'Saved override lost on revalidation'; end if;
 if private.manual_supervisor_available_for_slot(s,b.instructor_id,coverage_start-interval '1 minute',coverage_end,b.location,'flight',b.id) then raise exception 'Override leaked to altered times'; end if;
 if private.manual_supervisor_available_for_slot(s,b.instructor_id,coverage_start,coverage_end,b.location,'flight',null) then raise exception 'Override leaked to another booking'; end if;
 update senior_instructor_authorisations set qualification_expires_on=(coverage_start at time zone 'Australia/Sydney')::date-1 where instructor_id=s;
 if private.manual_supervisor_available_for_slot(s,b.instructor_id,coverage_start,coverage_end,b.location,'flight',b.id) then raise exception 'Override bypassed qualification'; end if;
 result:=private.supervision_slot_assessment(s,b.instructor_id,coverage_start,coverage_end,b.location,'flight',b.id);
 if result->>'canOverrideDuty' is distinct from 'false' or result->'reasons'->>0 not like '%qualification%' then raise exception 'Qualification block not explained: %',result; end if;
end $test$;
select 'Supervision override database checks passed (rolled back)' result;
rollback;

