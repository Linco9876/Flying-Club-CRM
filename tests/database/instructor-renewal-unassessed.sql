begin;
do $$
declare r public.instructor_compliance_records%rowtype; results jsonb; result_outcome text;
begin
 select * into strict r from public.instructor_compliance_records
 where check_type='renewal' and status='completed' order by created_at desc limit 1;
 perform set_config('request.jwt.claim.sub',r.examiner_cfi_id::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',r.examiner_cfi_id,'role','authenticated','aal','aal2')::text,true);
 results := jsonb_set(r.checklist,'{0,result}','"not_assessed"');
 update public.instructor_compliance_records set checklist=results where id=r.id
 returning outcome into result_outcome;
 if result_outcome <> 'satisfactory' then raise exception 'Not assessed blocked satisfactory renewal'; end if;
 results := jsonb_set(results,'{1,result}','"unsatisfactory"');
 update public.instructor_compliance_records set checklist=results,development_plan='Rollback regression test' where id=r.id
 returning outcome into result_outcome;
 if result_outcome <> 'unsatisfactory' then raise exception 'Below-standard item incorrectly passed'; end if;
end $$;
rollback;
select 'PASS: renewal accepts not assessed; unsatisfactory still fails; all changes rolled back' as result;
