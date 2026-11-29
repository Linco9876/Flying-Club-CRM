begin;
create temp table retest_completion_probe as select * from flight_review_records where false;
create trigger check_completion before update on retest_completion_probe
for each row execute function public.validate_flight_review_completion();
do $test$
declare kind text; template training_courses; attempt uuid; continued uuid; blocked boolean; result_value text;
begin
 perform set_config('request.jwt.claims','{"sub":"f0b05234-4be9-4791-86be-25a288fb54c3","role":"authenticated","aal":"aal2"}',true);
 foreach kind in array array['raaus_rpc_flight_test','raaus_cross_country_flight_test'] loop
  select * into strict template from training_courses where review_configuration->>'review_type'=kind;
  insert into flight_review_records(template_course_id,template_snapshot,candidate_id,reviewer_user_id,review_type,authority,review_date,created_by)
  values(template.id,jsonb_build_object('title',template.title,'review_configuration',jsonb_build_object('allowed_reviewer_roles',jsonb_build_array('cfi'),'checklist','[{"key":"passed","required":true},{"key":"unassessed","required":true},{"key":"training","required":true}]'::jsonb)),
   'bec6c048-1148-4fc4-ae65-907dff2a16e5','f0b05234-4be9-4791-86be-25a288fb54c3',kind,'raaus',current_date,'f0b05234-4be9-4791-86be-25a288fb54c3') returning id into attempt;
  insert into flight_review_record_items(review_record_id,template_item_key,section,code,title,required,result,notes)
   values(attempt,'passed','Competencies','COMP-1','Passed',true,'satisfactory','Original evidence'),
   (attempt,'unassessed','Competencies','COMP-2','Unassessed',true,'not_assessed','Not reached'),
   (attempt,'training','Competencies','COMP-3','Training',true,'further_training','Needs practice');
  update flight_review_records set flight_log_id='1b7b8d7c-8d26-45e8-a690-d872e30a3c4b',status='further_training_required',assessment_details='{"detailsConfirmed":true}',reviewer_summary='Rollback fixture: remaining assessment required',remedial_plan='Practice and assess remaining items',reviewer_sign_name='Rollback examiner',reviewer_sign_at=now() where id=attempt;
  continued:=start_rpc_retest(attempt);
  if not exists(select 1 from flight_review_record_items where review_record_id=continued and template_item_key='passed' and result='satisfactory' and carried_from_item_id is not null and notes='Original evidence') then raise exception 'Passed evidence not carried for %',kind; end if;
  if (select count(*) from flight_review_record_items where review_record_id=continued and template_item_key in ('unassessed','training') and result='not_assessed' and carried_from_item_id is null)<>2 then raise exception 'Outstanding items carried for %',kind; end if;
  insert into retest_completion_probe select * from flight_review_records where id=continued;
  foreach result_value in array array['not_assessed','further_training'] loop
   update flight_review_record_items set result=result_value where review_record_id=continued and carried_from_item_id is null;
   blocked:=false;
   begin update retest_completion_probe set status='completed' where id=continued;
   exception when others then if sqlerrm not like '%required review items have not been assessed as satisfactory%' then raise; end if; blocked:=true; end;
   if not blocked then raise exception '% allowed pass for %',result_value,kind; end if;
  end loop;
  update flight_review_record_items set result='satisfactory' where review_record_id=continued and carried_from_item_id is null;
  update retest_completion_probe set status='completed',completion_date=current_date,reviewer_sign_name='Rollback examiner',reviewer_sign_at=now(),
   assessment_details='{"applicantMembershipNumber":"TEST","applicantMembershipExpiry":"2027-01-01","totalFlightHours":50,"dualFlightHours":40,"commandFlightHours":10,"raausFlightHours":50,"endorsementsSought":["Cross Country"]}' where id=continued;
 end loop;
end $test$;
select 'PASS: RPC and XC preserve satisfactory evidence, reset both outstanding results, reject passes until all required items are satisfactory' result;
rollback;
