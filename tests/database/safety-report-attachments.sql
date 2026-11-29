begin;
insert into public.safety_reports(id,reporter_id,report_type,severity,title,description,involved_user_ids)
values('00000000-0000-4000-8000-000000001901','66af907e-202d-4318-b4e6-0a6360c0734a','hazard','low','Attachment test','Rolled back',array['ddf0738f-c04d-4f31-957a-3bab55fb455e'::uuid]);
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"66af907e-202d-4318-b4e6-0a6360c0734a","role":"authenticated","aal":"aal1"}',true);
insert into storage.objects(bucket_id,name) values('safety-report-files','00000000-0000-4000-8000-000000001901/00000000-0000-4000-8000-000000001902');
insert into public.safety_report_attachments(id,report_id,kind,filename,storage_path,content_type,size_bytes)
values('00000000-0000-4000-8000-000000001902','00000000-0000-4000-8000-000000001901','written_report','test.pdf','00000000-0000-4000-8000-000000001901/00000000-0000-4000-8000-000000001902','application/pdf',100);
do $$ begin
 if not exists(select 1 from public.safety_report_attachments where id='00000000-0000-4000-8000-000000001902') then raise exception 'Author cannot read attachment'; end if;
end $$;
select set_config('request.jwt.claims','{"sub":"ddf0738f-c04d-4f31-957a-3bab55fb455e","role":"authenticated","aal":"aal1"}',true);
do $$ begin
 if exists(select 1 from public.safety_report_attachments where id='00000000-0000-4000-8000-000000001902') then raise exception 'Involved member can see confidential file'; end if;
 if exists(select 1 from storage.objects where bucket_id='safety-report-files' and name like '00000000-0000-4000-8000-000000001901/%') then raise exception 'Involved member can bypass file restriction'; end if;
 begin
  insert into storage.objects(bucket_id,name) values('safety-report-files','00000000-0000-4000-8000-000000001901/denied');
  raise exception 'Involved member unexpectedly uploaded';
 exception when insufficient_privilege then null;
 end;
end $$;
select set_config('request.jwt.claims','{"sub":"6234396e-32da-47c0-a425-94739560b2e2","role":"authenticated","aal":"aal2"}',true);
do $$ begin
 if not exists(select 1 from storage.objects where bucket_id='safety-report-files' and name='00000000-0000-4000-8000-000000001901/00000000-0000-4000-8000-000000001902') then raise exception 'Staff cannot read file'; end if;
 if not exists(select 1 from public.safety_report_history where report_id='00000000-0000-4000-8000-000000001901' and new_values ? 'attachment_added') then raise exception 'Missing attachment audit'; end if;
end $$;
rollback;
