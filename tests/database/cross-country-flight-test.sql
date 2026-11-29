-- Regression fixture: run against the test database with these existing flight fixtures.
-- Everything, including generated notifications, is rolled back.
begin;

do $test$
declare
 c uuid:='bec6c048-1148-4fc4-ae65-907dff2a16e5';
 examiner uuid:='f0b05234-4be9-4791-86be-25a288fb54c3';
 template uuid:='68e45a92-5b7d-4eb1-a886-17b6ebf4dd11';
 attempt uuid; next_attempt uuid; snapshot jsonb; blocked boolean; d jsonb;
begin
 perform set_config('request.jwt.claims',jsonb_build_object('sub',examiner,'role','authenticated','aal','aal2')::text,true);
 if exists(select 1 from student_course_enrolments where student_id=c and course_id='5eabb192-0e8f-4fbc-b282-2af2eab09ffc') then raise exception 'Use a fixture candidate not enrolled in cross-country'; end if;
 select jsonb_build_object('title',title,'version',version,'course_purpose',course_purpose,'review_configuration',review_configuration) into snapshot from training_courses where id=template;
 insert into flight_review_records(template_course_id,template_snapshot,candidate_id,reviewer_user_id,review_type,authority,review_date,created_by)
 values(template,snapshot,c,examiner,'raaus_cross_country_flight_test','raaus',current_date,examiner) returning id into attempt;
 insert into flight_review_record_items(review_record_id,template_item_key,section,code,title,guidance,required,result,sort_order)
 select attempt,x->>'key',x->>'section',x->>'code',x->>'title',x->>'guidance',(x->>'required')::boolean,
 case when x->>'key'='XC-NAV-07' then 'further_training' when x->>'key'='XC-NAV-08' then 'not_assessed' else 'satisfactory' end,ord::int
 from jsonb_array_elements(snapshot->'review_configuration'->'checklist') with ordinality as t(x,ord);
 blocked:=false;
 begin update flight_review_records set status='further_training_required',reviewer_summary='Lost procedure requires further training',reviewer_sign_name='Regression examiner',reviewer_sign_at=now(),assessment_details='{"detailsConfirmed":true}' where id=attempt;
 exception when others then if sqlerrm not like '%Attach the test flight log%' then raise; end if; blocked:=true; end;
 if not blocked then raise exception 'Unflown assessment submitted'; end if;
 update flight_review_records set flight_log_id='1b7b8d7c-8d26-45e8-a690-d872e30a3c4b',status='further_training_required',reviewer_summary='Lost procedure requires further training',remedial_plan='Practice position fixing',reviewer_sign_name='Regression examiner',reviewer_sign_at=now(),assessment_details='{"detailsConfirmed":true}' where id=attempt;
 if exists(select 1 from training_records where flight_review_record_id=attempt) then raise exception 'Standalone test created an unrelated course record'; end if;
 next_attempt:=public.start_rpc_retest(attempt);
 if not exists(select 1 from flight_review_records where id=next_attempt and review_type='raaus_cross_country_flight_test' and retest_root_id=attempt) then raise exception 'Wrong continuation type/root'; end if;
 if (select count(*) from flight_review_record_items where review_record_id=next_attempt and carried_from_item_id is not null)<>15 then raise exception 'Wrong satisfactory carry-forward count'; end if;
 if (select count(*) from flight_review_record_items where review_record_id=next_attempt and code in ('XC-NAV-07','XC-NAV-08') and result='not_assessed' and carried_from_item_id is null)<>2 then raise exception 'Outstanding components incorrectly carried forward'; end if;
 if exists(select 1 from flight_review_record_items where review_record_id=next_attempt and code like 'XC-CMP-%' and (result<>'not_assessed' or carried_from_item_id is not null)) then raise exception 'Completion paperwork was carried forward'; end if;
 blocked:=false;
 begin update flight_review_records set flight_log_id='1b7b8d7c-8d26-45e8-a690-d872e30a3c4b' where id=next_attempt;
 exception when others then if sqlerrm not like '%different, later flight%' then raise; end if; blocked:=true; end;
 if not blocked then raise exception 'Same flight accepted as retest'; end if;
 blocked:=false;
 begin update flight_review_record_items set notes='altered evidence' where review_record_id=attempt and code='XC-NAV-01';
 exception when others then if sqlerrm not like '%Submitted%' then raise; end if; blocked:=true; end;
 if not blocked then raise exception 'Submitted evidence changed'; end if;
 insert into student_course_enrolments(student_id,course_id,enrolled_by,status) values(c,'5eabb192-0e8f-4fbc-b282-2af2eab09ffc',examiner,'active');
 update flight_review_record_items set result='satisfactory' where review_record_id=next_attempt and carried_from_item_id is null;
 d:=jsonb_build_object('detailsConfirmed',true,'applicantMembershipNumber','TEST','applicantMembershipExpiry','2027-01-01','totalFlightHours',50,'dualFlightHours',40,'commandFlightHours',10,'raausFlightHours',50,'trainingSchool','External school regression fixture','testRoute','YBDG - test route','navigationDualHours',10,'navigationSoloHours',2);
 -- Exercise each outstanding result against the real submission guards.
 update flight_review_records set flight_log_id='a2a925e0-c015-4311-a9b3-48f7c8fe1fa3',assessment_details=d,reviewer_summary='Retest fixture',reviewer_sign_name='Regression examiner',reviewer_sign_at=now(),logbook_entry_confirmed=true where id=next_attempt;
 update flight_review_record_items set result='not_assessed' where review_record_id=next_attempt and code='XC-NAV-08';
 blocked:=false;
 begin update flight_review_records set status='completed' where id=next_attempt;
 exception when others then if sqlerrm not like '%required review items have not been assessed as satisfactory%' then raise; end if; blocked:=true; end;
 if not blocked then raise exception 'Not assessed item allowed a pass'; end if;
 update flight_review_record_items set result='further_training' where review_record_id=next_attempt and code='XC-NAV-08';
 blocked:=false;
 begin update flight_review_records set status='completed' where id=next_attempt;
 exception when others then if sqlerrm not like '%required review items have not been assessed as satisfactory%' then raise; end if; blocked:=true; end;
 if not blocked then raise exception 'Further training item allowed a pass'; end if;
 update flight_review_record_items set result='satisfactory' where review_record_id=next_attempt and code='XC-NAV-08';
 update flight_review_records set flight_log_id='a2a925e0-c015-4311-a9b3-48f7c8fe1fa3',assessment_details=d,reviewer_summary='Satisfactory retest',reviewer_sign_name='Regression examiner',reviewer_sign_at=now(),logbook_entry_confirmed=true,status='completed' where id=next_attempt;
 if not exists(select 1 from training_records where flight_review_record_id=next_attempt and course_id='5eabb192-0e8f-4fbc-b282-2af2eab09ffc' and flight_review_result='pass' and flight_review_type='RAAus RPC Cross-Country Flight Test') then raise exception 'Course result not linked'; end if;
 if not exists(select 1 from student_course_enrolments where student_id=c and course_id='5eabb192-0e8f-4fbc-b282-2af2eab09ffc' and status='completed') then raise exception 'Course not completed'; end if;
end $test$;
select 'Cross-country draft, standalone, continuation, evidence protection and course completion passed (rolled back)' result;

rollback;

