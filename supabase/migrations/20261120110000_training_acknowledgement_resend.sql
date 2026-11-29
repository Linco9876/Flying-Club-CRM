-- Serialize acknowledgement sends per record and reserve the hourly resend slot
-- before contacting the email provider. Token rows retain sender and delivery history.
create or replace function public.claim_training_acknowledgement_email(
 p_record_id uuid, p_actor_id uuid, p_token_hash text, p_metadata jsonb, p_resend boolean default false
) returns jsonb language plpgsql security definer set search_path=public as $$
declare
 r public.training_records%rowtype;
 t public.training_record_acknowledgement_tokens%rowtype;
 v_last timestamptz;
 v_email text;
 v_id uuid;
begin
 select * into r from public.training_records where id=p_record_id for update;
 if not found then raise exception 'Training record not found'; end if;
 if not exists(select 1 from public.users where id=p_actor_id and is_active is not false and
   (role::text in ('admin','cfi','senior_instructor','instructor') or exists
    (select 1 from public.user_roles where user_id=p_actor_id and role::text in ('admin','cfi','senior_instructor','instructor')))) then
   raise exception 'Only instructors or admins can send lesson record links';
 end if;
 if r.status <> 'submitted' or coalesce(r.student_ack,false) or not (
  coalesce((select force_student_acknowledgement_for_all_courses from public.training_syllabus_settings limit 1),false)
  or coalesce((select requires_student_acknowledgement from public.training_courses where id=r.course_id),false)
 ) then return jsonb_build_object('skipped',true,'reason','This record is not awaiting student acknowledgement'); end if;
 select email into v_email from public.users where id=r.student_id;
 if nullif(trim(v_email),'') is null then raise exception 'The student does not have an email address'; end if;
 select max(greatest(created_at,sent_at)) into v_last from public.training_record_acknowledgement_tokens where training_record_id=r.id;
 if p_resend and v_last > now()-interval '1 hour' then
   return jsonb_build_object('rateLimited',true,'retryAt',v_last+interval '1 hour');
 end if;
 select * into t from public.training_record_acknowledgement_tokens
 where training_record_id=r.id and used_at is null and superseded_at is null order by created_at desc limit 1;
 if not p_resend and t.metadata->>'recordFingerprint'=p_metadata->>'recordFingerprint' and t.send_error is null
 and t.expires_at>now() and (t.sent_at is not null or t.created_at>now()-interval '5 minutes') then
   return jsonb_build_object('duplicateSuppressed',true,'emailSent',t.sent_at is not null);
 end if;
 insert into public.training_record_acknowledgement_tokens(training_record_id,student_id,token_hash,recipient_email,created_by,metadata)
 values(r.id,r.student_id,p_token_hash,v_email,p_actor_id,p_metadata || jsonb_build_object('manualResend',p_resend)) returning id into v_id;
 return jsonb_build_object('tokenId',v_id,'retryAt',now()+interval '1 hour');
end;
$$;
revoke all on function public.claim_training_acknowledgement_email(uuid,uuid,text,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.claim_training_acknowledgement_email(uuid,uuid,text,jsonb,boolean) to service_role;
