begin;
do $$
declare
 v_record uuid;
 v_actor uuid;
 v_result jsonb;
 v_first uuid;
 v_second uuid;
 v_metadata jsonb := '{"recordFingerprint":"resend-test","test":true}'::jsonb;
begin
 select r.id into v_record from public.training_records r join public.training_courses c on c.id=r.course_id
 join public.users u on u.id=r.student_id
 where r.status='submitted' and not coalesce(r.student_ack,false) and c.requires_student_acknowledgement
 and nullif(trim(u.email),'') is not null limit 1;
 if v_record is null then raise exception 'No pending record available for rolled-back test'; end if;
 select id into v_actor from public.users where role::text='admin' and is_active is not false limit 1;
 perform 1 from public.training_records where id=v_record for update;
 update public.training_record_acknowledgement_tokens set created_at=now()-interval '2 hours',sent_at=now()-interval '2 hours' where training_record_id=v_record;
 v_result:=public.claim_training_acknowledgement_email(v_record,v_actor,repeat('a',64),v_metadata,true);
 v_first:=(v_result->>'tokenId')::uuid;
 if v_first is null then raise exception 'First resend not reserved: %',v_result; end if;
 v_result:=public.claim_training_acknowledgement_email(v_record,v_actor,repeat('b',64),v_metadata,true);
 if not coalesce((v_result->>'rateLimited')::boolean,false) then raise exception 'Repeated resend not blocked'; end if;
 v_result:=public.claim_training_acknowledgement_email(v_record,v_actor,repeat('b',64),v_metadata,false);
 if not coalesce((v_result->>'duplicateSuppressed')::boolean,false) then raise exception 'In-flight automatic duplicate not suppressed'; end if;
 update public.training_record_acknowledgement_tokens set created_at=now()-interval '61 minutes' where id=v_first;
 v_result:=public.claim_training_acknowledgement_email(v_record,v_actor,repeat('b',64),v_metadata,true);
 v_second:=(v_result->>'tokenId')::uuid;
 if v_second is null then raise exception 'Resend after one hour not allowed'; end if;
 if not exists(select 1 from public.training_record_acknowledgement_tokens where id=v_second and created_by=v_actor and metadata->>'manualResend'='true') then raise exception 'Missing resend audit'; end if;
 if has_function_privilege('authenticated','public.claim_training_acknowledgement_email(uuid,uuid,text,jsonb,boolean)','execute') then raise exception 'Client must not bypass Edge authorization'; end if;
end $$;
select 'Passed: hourly limit, pending-send deduplication, next-hour resend, audit, service-only permissions. No emails sent; test changes rolled back.' as result;
rollback;
