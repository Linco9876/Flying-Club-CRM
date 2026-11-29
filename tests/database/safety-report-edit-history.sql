begin;
select set_config('request.jwt.claims','{"sub":"f0b05234-4be9-4791-86be-25a288fb54c3","role":"authenticated","aal":"aal2"}',true);
set local role authenticated;
do $test$
declare rid uuid; aid uuid; v integer; n integer; actor uuid;
begin
 select id into aid from public.aircraft where registration like '%5167%' limit 1;
 insert into public.safety_reports(reporter_id,report_type,severity,title,description)
 values(auth.uid(),'hazard','low','Audit regression fixture','Temporary rollback-only record') returning id into rid;
 update public.safety_reports set aircraft_id=aid where id=rid and revision=0;
 select revision into v from public.safety_reports where id=rid;
 if v<>1 then raise exception 'Revision did not advance'; end if;
 select count(*),max(changed_by::text)::uuid into n,actor from public.safety_report_history
 where report_id=rid and action='updated' and old_values->>'aircraft_id' is null and new_values->>'aircraft_id'=aid::text;
 if n<>1 or actor<>auth.uid() then raise exception 'Aircraft update audit missing'; end if;
 update public.safety_reports set title='Stale overwrite' where id=rid and revision=0;
 get diagnostics n=row_count;
 if n<>0 then raise exception 'Stale write accepted'; end if;
 update public.safety_reports set status='under_review' where id=rid and revision=1;
 select count(*) into n from public.safety_report_history where report_id=rid;
 if n<>3 then raise exception 'Status audit missing'; end if;
 begin
  update public.safety_report_history set changed_by_name='Tampered' where report_id=rid;
  raise exception 'History was editable';
 exception when insufficient_privilege then null; end;
 begin
  delete from public.safety_report_history where report_id=rid;
  raise exception 'History was deletable';
 exception when insufficient_privilege then null; end;
 begin
  update public.safety_reports set created_at=now()-interval '1 day' where id=rid;
  raise exception 'Original identity was editable';
 exception when raise_exception then
  if sqlerrm='Original identity was editable' then raise; end if;
 end;
 delete from public.safety_reports where id=rid;
 select count(*) into n from public.safety_report_history where report_id=rid;
 if n<>4 then raise exception 'Delete lost audit history'; end if;
end $test$;
reset role;
select set_config('request.jwt.claims',jsonb_build_object('sub',(select id from public.users where role='student' and is_active and coalesce(portal_access_scope,'full')='full' limit 1),'role','authenticated','aal','aal1')::text,true);
set local role authenticated;
do $test$ begin
 if exists(select 1 from public.safety_report_history) then raise exception 'Member can read staff history'; end if;
end $test$;
reset role;
select 'PASS: aircraft/status history, actor, stale-write protection, identity protection, history immutability and retention, member privacy' result;
rollback;

