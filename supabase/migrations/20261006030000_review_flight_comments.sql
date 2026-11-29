-- NULL retains legacy linked-lesson comments; an empty string is an intentional blank.
alter table public.flight_review_records add column if not exists flight_comments text;
comment on column public.flight_review_records.flight_comments is 'Overall flight narrative and debrief for this specific review/test attempt.';
-- Preserve existing acknowledgement fingerprints when the new field is NULL.
create or replace function private.review_ack_fingerprint(p_id uuid) returns text
language sql stable security definer set search_path=public,extensions,pg_temp as $$
  select encode(digest((jsonb_build_object(
    'record',(case when r.flight_comments is null then to_jsonb(r)-'flight_comments' else to_jsonb(r) end)-array['updated_at','updated_by','version','candidate_ack','candidate_ack_name','candidate_ack_at','source_training_record_id'],
    'items',coalesce((select jsonb_agg(to_jsonb(i)-array['updated_at'] order by i.id) from public.flight_review_record_items i where i.review_record_id=r.id),'[]'::jsonb)
  ))::text,'sha256'),'hex') from public.flight_review_records r where r.id=p_id;
$$;
revoke all on function private.review_ack_fingerprint(uuid) from public,anon,authenticated,service_role;


create or replace function public.get_review_acknowledgement(p_token text) returns jsonb
language plpgsql security definer set search_path=public,private,extensions,pg_temp as $$
declare t public.review_acknowledgement_tokens%rowtype; result jsonb;
begin
  if length(coalesce(p_token,''))<32 or length(p_token)>256 then return jsonb_build_object('valid',false,'error','Invalid review acknowledgement link'); end if;
  select * into t from public.review_acknowledgement_tokens where token_hash=encode(digest(p_token,'sha256'),'hex');
  if not found or t.used_at is not null or t.superseded_at is not null or t.expires_at<=now() then
    return jsonb_build_object('valid',false,'error','This review link has expired, been replaced or already been used.');
  end if;
  if t.record_fingerprint is distinct from private.review_ack_fingerprint(t.review_record_id) then
    return jsonb_build_object('valid',false,'error','This record has changed. Please ask your instructor for a new link.');
  end if;
  select jsonb_build_object('valid',true,'expiresAt',t.expires_at,'recordId',r.id,
    'studentName',candidate.name,'instructorName',coalesce(nullif(r.external_examiner_name,''),reviewer.name),
    'courseTitle','Flight reviews and tests','lessonTitle',r.template_snapshot->>'title','lessonDate',r.review_date,
    'aircraftType',r.aircraft_type,'registration',r.registration,'flightMinutes',r.flight_minutes,'groundMinutes',r.ground_minutes,
    'comments',coalesce(r.flight_comments,(select tr.comments from public.training_records tr where tr.id=r.source_training_record_id),''),'formalFindings',r.reviewer_summary,'nextLesson',r.remedial_plan,'isFlightReview',true,
    'reviewType',r.template_snapshot->>'title','reviewResult',case when r.status='completed' then 'Completed' else 'Further training required' end,
    'sequenceResults',coalesce((select jsonb_agg(jsonb_build_object('code',i.code,'title',concat_ws(' — ',i.title,nullif(i.notes,'')),
      'competence',replace(i.result,'_',' ')) order by i.sort_order,i.id) from public.flight_review_record_items i where i.review_record_id=r.id),'[]'::jsonb)
  ) into result from public.flight_review_records r
    join public.users candidate on candidate.id=r.candidate_id left join public.users reviewer on reviewer.id=r.reviewer_user_id
    where r.id=t.review_record_id and r.status in ('completed','further_training_required') and not r.candidate_ack
      and coalesce((r.template_snapshot#>>'{review_configuration,candidate_ack_required}')::boolean,false);
  return coalesce(result,jsonb_build_object('valid',false,'error','This record no longer requires acknowledgement.'));
end $$;


CREATE OR REPLACE FUNCTION private.sync_rpc_course_record(p_review_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare r public.flight_review_records%rowtype; l public.training_lessons%rowtype; f public.flight_logs%rowtype; tid uuid;
begin
  select * into r from public.flight_review_records where id=p_review_id;
  if r.review_type not in ('raaus_rpc_flight_test','raaus_cross_country_flight_test') or r.status not in ('completed','further_training_required') or r.flight_log_id is null then return; end if;
  update public.flight_logs set training_record_status='recorded' where id=r.flight_log_id;
  select lesson.* into l from public.training_lessons lesson join public.student_course_enrolments e on e.course_id=lesson.course_id
  where e.student_id=r.candidate_id and e.status in ('active','completed') and lesson.flight_review_template_id=r.template_course_id
  order by e.enrolled_at limit 1;
  if not found then return; end if;
  select * into f from public.flight_logs where id=r.flight_log_id;
  select id into tid from public.training_records where flight_review_record_id=r.id;
  if tid is null and r.source_training_record_id is not null then
    select id into tid from public.training_records where id=r.source_training_record_id and status='draft' and student_id=r.candidate_id;
  end if;
  if tid is null then
    insert into public.training_records(student_id,instructor_id,date,comments,status,flight_review_record_id)
      values(r.candidate_id,coalesce(r.reviewer_user_id,r.created_by),r.review_date,coalesce(r.flight_comments,f.comments,''),'draft',r.id) returning id into tid;
  end if;
  update public.training_records set course_id=l.course_id,lesson_id=l.id,flight_review_record_id=r.id,
    flight_log_id=f.id,booking_id=f.booking_id,date=r.review_date,aircraft_id=r.aircraft_id,aircraft_type=r.aircraft_type,registration=r.registration,
    dual_time_min=round(coalesce(f.dual_time,0)*60),solo_time_min=round(coalesce(f.solo_time,0)*60),
    comments=coalesce(r.flight_comments,f.comments,''),is_flight_review=true,flight_review_type=case when r.review_type='raaus_cross_country_flight_test' then 'RAAus RPC Cross-Country Flight Test' else 'RAAus RPC Flight Test' end,
    flight_review_result=case when r.status='completed' then 'pass' else 'fail' end,
    flight_review_notes=concat_ws(E'\n',nullif(r.reviewer_summary,''),nullif(r.remedial_plan,'')),
    instructor_sign_timestamp=r.reviewer_sign_at,status='submitted',updated_at=now()
  where id=tid;
  if r.source_training_record_id is distinct from tid then
    update public.flight_review_records set source_training_record_id=tid where id=r.id;
  end if;
  update public.flight_logs set training_record_status='recorded' where id=f.id;
end $function$;
select private.assert_function_permission_manifest();
notify pgrst,'reload schema';
