begin;
select set_config('request.jwt.claim.sub','f0b05234-4be9-4791-86be-25a288fb54c3',true);
select set_config('request.jwt.claims','{"sub":"f0b05234-4be9-4791-86be-25a288fb54c3","role":"service_role","aal":"aal2"}',true);
do $$
declare original public.flight_review_records%rowtype; replacement uuid; second_replacement uuid;
begin
  select * into strict original from public.flight_review_records
  where status='cancelled' and source_training_record_id is not null
    and not exists (select 1 from public.flight_review_records a
      where a.source_training_record_id=flight_review_records.source_training_record_id
        and a.status<>'cancelled')
  order by created_at desc limit 1;
  insert into public.flight_review_records
    (template_course_id,template_snapshot,source_training_record_id,candidate_id,
     reviewer_user_id,review_type,authority,status,review_date)
  values (original.template_course_id,original.template_snapshot,original.source_training_record_id,
    original.candidate_id,original.reviewer_user_id,original.review_type,original.authority,'draft',original.review_date)
  returning id into replacement;
  begin
    insert into public.flight_review_records
      (template_course_id,template_snapshot,source_training_record_id,candidate_id,
       reviewer_user_id,review_type,authority,status,review_date)
    values (original.template_course_id,original.template_snapshot,original.source_training_record_id,
      original.candidate_id,original.reviewer_user_id,original.review_type,original.authority,'draft',original.review_date);
    raise exception 'Duplicate active review was incorrectly allowed';
  exception when unique_violation then null;
  end;
  update public.flight_review_records set status='cancelled' where id=replacement;
  insert into public.flight_review_records
    (template_course_id,template_snapshot,source_training_record_id,candidate_id,
     reviewer_user_id,review_type,authority,status,review_date)
  values (original.template_course_id,original.template_snapshot,original.source_training_record_id,
    original.candidate_id,original.reviewer_user_id,original.review_type,original.authority,'draft',original.review_date)
  returning id into second_replacement;
  if not exists(select 1 from public.flight_review_records where id=original.id
    and status='cancelled' and source_training_record_id=original.source_training_record_id) then
    raise exception 'Cancelled source history lost';
  end if;
  if not exists(select 1 from public.flight_review_record_audit where review_record_id=replacement
    and new_data->>'status'='cancelled') then raise exception 'Cancellation audit missing'; end if;
end $$;
rollback;
select 'PASS: replacement starts, active duplicates blocked, repeat cancellation/replacement works, source and audit preserved; all fixtures rolled back' as result;
