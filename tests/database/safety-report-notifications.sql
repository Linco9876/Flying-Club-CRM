begin;
select set_config('request.jwt.claims','{"sub":"f0b05234-4be9-4791-86be-25a288fb54c3","role":"service_role","aal":"aal2"}',true);
do $$
declare test_report_id uuid; notification_id uuid; item public.notifications%rowtype;
begin
 insert into public.safety_reports(reporter_id,report_type,severity,title,description)
 values(auth.uid(),'hazard','low','Safety delivery regression test','Original description') returning id into test_report_id;
 if not exists(select 1 from public.safety_report_email_outbox o where o.report_id=test_report_id and o.report_snapshot->>'description'='Original description' and sent_at is null) then raise exception 'Submission not queued'; end if;
 update public.safety_reports set description='Updated description' where id=test_report_id;
 if (select count(*) from public.safety_report_email_outbox o where o.report_id=test_report_id)<>1 then raise exception 'Edit queued duplicate'; end if;
 if not exists(select 1 from public.safety_report_email_outbox o where o.report_id=test_report_id and report_snapshot->>'description'='Original description') then raise exception 'Original submission snapshot changed'; end if;
 insert into public.notifications(user_id,type,title,message,metadata)
 values('ddf0738f-c04d-4f31-957a-3bab55fb455e','safety_report','Reported by Confidential Name','Confidential Name submitted this',jsonb_build_object('route','/safety','reporter_id',auth.uid(),'reporter_name','Confidential Name')) returning id into notification_id;
 select * into item from public.notifications where id=notification_id;
 if item.title<>'Safety report update' or item.message<>'A safety report is available for you to review in the portal.' or item.metadata<>'{"route":"/safety"}'::jsonb then raise exception 'Notification leaked identity'; end if;
 update public.notifications set message='Confidential Name' where id=notification_id;
 if exists(select 1 from public.notifications where id=notification_id and message like '%Confidential%') then raise exception 'Notification update leaked identity'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"ddf0738f-c04d-4f31-957a-3bab55fb455e","role":"authenticated","aal":"aal1"}',true);
do $$ begin
 if has_table_privilege(current_user,'public.safety_report_email_outbox','SELECT') then raise exception 'Member can read confidential delivery queue'; end if;
end $$;
rollback;
