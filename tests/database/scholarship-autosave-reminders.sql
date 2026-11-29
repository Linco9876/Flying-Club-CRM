begin;
do $test$
declare y integer:=2196; aid uuid; claims jsonb; d jsonb; result jsonb; saved text; blocked boolean;
begin
 perform public.scholarship_action('create-round',jsonb_build_object('year',y,'copy_year',2027));
 update scholarship_rounds set state='closed' where year=y;
 update scholarship_programs set published=true,study_at=now()-interval '1 hour',booking_at=now()+interval '30 days',panel_release=now()+interval '40 days',
 questions='[{"prompt":"Q1","options":["A","B"],"correct":1},{"prompt":"Q2","options":["A","B"],"correct":0}]' where year=y;
 insert into scholarship_applications(year,email,form,submitted_at) values(y,'reminders@example.invalid','{"name":"Test"}',now()-interval '1 day') returning id into aid;
 -- An unfinished application must never receive stage messages.
 insert into scholarship_applications(year,email,form) values(y,'draft@example.invalid','{}');
 claims:=public.scholarship_stage_email_worker('claim');
 select c into d from jsonb_array_elements(claims) c join scholarship_stage_emails e on e.id=(c->>'id')::uuid where e.application_id=aid;
 if d is null or (select count(*) from scholarship_stage_emails where application_id=aid)<>1 then raise exception 'Missing or duplicate opening'; end if;
 if exists(select 1 from scholarship_stage_emails e join scholarship_applications a on a.id=e.application_id where a.submitted_at is null) then raise exception 'Draft emailed'; end if;
 result:=public.scholarship_stage_email_worker('validate',(d->>'id')::uuid,(d->>'attempts')::int);
 if result->>'stage'<>'reading' or result->>'kind'<>'opening' then raise exception 'Incorrect opening payload'; end if;
 perform public.scholarship_stage_email_worker('sent',(d->>'id')::uuid,(d->>'attempts')::int);
 perform public.scholarship_stage_email_worker('claim');
 if (select attempts from scholarship_stage_emails where id=(d->>'id')::uuid)<>1 then raise exception 'Sent notice reclaimed'; end if;
 update scholarship_programs set study_at=now()-interval '311 hours' where year=y;
 if exists(select 1 from private.scholarship_due_stage_emails where application_id=aid and kind='deadline') then raise exception 'Reminder too early'; end if;
 update scholarship_programs set study_at=now()-interval '313 hours' where year=y;
 claims:=public.scholarship_stage_email_worker('claim');
 select c into d from jsonb_array_elements(claims) c join scholarship_stage_emails e on e.id=(c->>'id')::uuid where e.application_id=aid;
 if public.scholarship_stage_email_worker('validate',(d->>'id')::uuid,(d->>'attempts')::int)->>'kind' is distinct from 'deadline' then raise exception '24 hour reminder missing'; end if;
 update scholarship_applications set study_completed_at=now() where id=aid;
 if public.scholarship_stage_email_worker('validate',(d->>'id')::uuid,(d->>'attempts')::int) is not null then raise exception 'Completed reading still reminded'; end if;
 update scholarship_programs set study_at=now()-interval '337 hours' where year=y;
 claims:=public.scholarship_stage_email_worker('claim');
 select c into d from jsonb_array_elements(claims) c join scholarship_stage_emails e on e.id=(c->>'id')::uuid where e.application_id=aid;
 if public.scholarship_stage_email_worker('validate',(d->>'id')::uuid,(d->>'attempts')::int)->>'stage' is distinct from 'exam' then raise exception 'Exam opening missing'; end if;
 -- Real partial saves survive reload and don't submit the exam.
 result:=public.scholarship_journey('exam-save',jsonb_build_object('year',y,'answers','[1,null]'::jsonb,'expected_saved_at',null),'reminders@example.invalid',null);
 saved:=result->>'exam_saved_at';
 if saved is null or result->>'exam_submitted' is not null then raise exception 'Invalid autosave state'; end if;
 result:=public.scholarship_journey('candidate-home',jsonb_build_object('year',y),'reminders@example.invalid',null);
 if result->'answers'<>'[1,null]'::jsonb or result->>'exam_saved_at'<>saved then raise exception 'Reload lost autosave'; end if;
 blocked:=false;
 begin
 perform public.scholarship_journey('exam-save',jsonb_build_object('year',y,'answers','[0,0]'::jsonb,'expected_saved_at',null),'reminders@example.invalid',null);
 exception when raise_exception then blocked:=true; end;
 if not blocked then raise exception 'Stale tab overwrote answers'; end if;
 update scholarship_programs set study_at=now()-interval '481 hours' where year=y;
 claims:=public.scholarship_stage_email_worker('claim');
 select c into d from jsonb_array_elements(claims) c join scholarship_stage_emails e on e.id=(c->>'id')::uuid where e.application_id=aid;
 if public.scholarship_stage_email_worker('validate',(d->>'id')::uuid,(d->>'attempts')::int)->>'kind' is distinct from 'deadline' then raise exception 'Saved but unsubmitted exam was not reminded'; end if;
 perform public.scholarship_stage_email_worker('failed',(d->>'id')::uuid,(d->>'attempts')::int);
 update scholarship_stage_emails set next_attempt_at=now()-interval '1 second' where id=(d->>'id')::uuid;
 claims:=public.scholarship_stage_email_worker('claim');
 select c into d from jsonb_array_elements(claims) c join scholarship_stage_emails e on e.id=(c->>'id')::uuid where e.application_id=aid;
 if (d->>'attempts')::int<>2 then raise exception 'Email retry failed'; end if;
 if public.scholarship_stage_email_worker('validate',(d->>'id')::uuid,1) is not null then raise exception 'Stale worker lease accepted'; end if;
 perform public.scholarship_journey('exam-submit',jsonb_build_object('year',y,'answers','[1,0]'::jsonb,'expected_saved_at',saved),'reminders@example.invalid',null);
 if public.scholarship_stage_email_worker('validate',(d->>'id')::uuid,(d->>'attempts')::int) is not null then raise exception 'Submitted exam still reminded'; end if;
 update scholarship_applications set exam_submitted=null where id=aid;
 update scholarship_programs set study_at=now()-interval '505 hours' where year=y;
 if exists(select 1 from private.scholarship_due_stage_emails where application_id=aid) then raise exception 'Closed stage emailed'; end if;
 update scholarship_programs set study_at=now()-interval '337 hours',published=false where year=y;
 if exists(select 1 from private.scholarship_due_stage_emails where application_id=aid) then raise exception 'Draft program emailed'; end if;
 update scholarship_programs set published=true where year=y;
 update scholarship_rounds set state='archived' where year=y;
 if exists(select 1 from private.scholarship_due_stage_emails where application_id=aid) then raise exception 'Archived program emailed'; end if;
 if has_function_privilege('anon','public.scholarship_stage_email_worker(text,uuid,integer)','execute') or has_function_privilege('authenticated','public.scholarship_stage_email_worker(text,uuid,integer)','execute') then raise exception 'Worker exposed to browser'; end if;
end $test$;
rollback;
