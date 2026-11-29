begin;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"ddf0738f-c04d-4f31-957a-3bab55fb455e","role":"authenticated","aal":"aal1"}',true);
do $$
declare report jsonb;
begin
  select value into report from public.list_visible_safety_reports() value
  where value->>'id'='66f23c5c-6ba8-42da-a6ea-18d857f53ca9';
  if report is null then raise exception 'Involved member lost report access'; end if;
  if report->>'reporter_id' is not null or report->>'reporter' is not null then raise exception 'Reporter identity leaked'; end if;
  if exists(select 1 from public.safety_reports) then raise exception 'Member can bypass redaction'; end if;
  if exists(select 1 from public.safety_report_history) then raise exception 'Member can read identity in audit'; end if;
  insert into public.safety_reports(reporter_id,report_type,severity,title,description,involved_user_ids)
  values(auth.uid(),'hazard','low','Privacy regression test - rolled back','Test only',array[]::uuid[]);
  if not exists(select 1 from public.list_visible_safety_reports() value where value->>'title'='Privacy regression test - rolled back' and (value->>'is_own_report')::boolean)
  then raise exception 'Reporter lost own report access'; end if;
end $$;
select set_config('request.jwt.claims','{"sub":"66af907e-202d-4318-b4e6-0a6360c0734a","role":"authenticated","aal":"aal1"}',true);
do $$ begin
  if exists(select 1 from public.list_visible_safety_reports() value where value->>'id'='66f23c5c-6ba8-42da-a6ea-18d857f53ca9') then raise exception 'Unrelated member can read report'; end if;
end $$;
select set_config('request.jwt.claims','{"sub":"6234396e-32da-47c0-a425-94739560b2e2","role":"authenticated","aal":"aal2"}',true);
do $$ begin
  if not exists(select 1 from public.list_visible_safety_reports() value where value->>'id'='66f23c5c-6ba8-42da-a6ea-18d857f53ca9' and value->>'reporter_id' is not null and value->'reporter'->>'name' is not null)
  then raise exception 'Staff cannot see reporter identity'; end if;
end $$;
rollback;
