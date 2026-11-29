begin;
do $test$
declare aid uuid; mid uuid; report record;
begin
 perform scholarship_action('create-round','{"year":2195,"copy_year":2027}');
 insert into scholarship_applications(year,email,form,submitted_at) values(2195,'activity@example.invalid','{"name":"Test Applicant"}',now()) returning id into aid;
 insert into scholarship_stage_emails(application_id,stage,kind) values(aid,'reading','opening') returning id into mid;
 if not exists(select 1 from scholarship_email_messages where id=mid and email='activity@example.invalid' and year=2195 and status='pending') then raise exception 'Queue not tracked'; end if;
 update scholarship_stage_emails set status='sent',sent_at=now() where id=mid;
 select * into report from scholarship_email_activity where id=mid;
 if report.accepted_at is null or report.delivered_at is not null or report.opened_at is not null then raise exception 'Sent incorrectly implies delivered/opened'; end if;
 insert into scholarship_email_events values('fixture-delivered',mid,'delivered',now()-interval '2 minutes',null,null),('fixture-opened',mid,'opened',now()-interval '1 minute',null,null),('fixture-proxy',mid,'loadedByProxy',now(),null,null),('fixture-click',mid,'click',now(), 'https://example.invalid/scholarship',null);
 insert into scholarship_email_events values('fixture-click',mid,'click',now(),null,null) on conflict(event_key) do nothing;
 select * into report from scholarship_email_activity where id=mid;
 if report.delivered_at is null or report.opened_at is null or report.clicked_at is null or report.opens<>1 or report.clicks<>1 then raise exception 'Events duplicated or privacy load counted as open'; end if;
 if has_table_privilege('anon','scholarship_email_activity','select') or has_table_privilege('authenticated','scholarship_email_messages','select') or has_table_privilege('authenticated','scholarship_email_events','select') then raise exception 'Candidate can access email history'; end if;
end $test$;
rollback;
