create table public.review_acknowledgement_tokens (
  id uuid primary key default gen_random_uuid(),
  review_record_id uuid not null references public.flight_review_records(id) on delete cascade,
  token_hash text not null unique check(length(token_hash)=64),
  record_fingerprint text not null,
  expires_at timestamptz not null default now()+interval '14 days',
  created_at timestamptz not null default now(),
  used_at timestamptz, superseded_at timestamptz, sent_at timestamptz, send_error text
);
create index on public.review_acknowledgement_tokens(review_record_id,created_at desc);
alter table public.review_acknowledgement_tokens enable row level security;
revoke all on public.review_acknowledgement_tokens from public,anon,authenticated;
grant all on public.review_acknowledgement_tokens to service_role;

create function private.review_ack_fingerprint(p_id uuid) returns text
language sql stable security definer set search_path=public,extensions,pg_temp as $$
  select encode(digest((jsonb_build_object(
    'record',to_jsonb(r)-array['updated_at','updated_by','version','candidate_ack','candidate_ack_name','candidate_ack_at','source_training_record_id'],
    'items',coalesce((select jsonb_agg(to_jsonb(i)-array['updated_at'] order by i.id) from public.flight_review_record_items i where i.review_record_id=r.id),'[]'::jsonb)
  ))::text,'sha256'),'hex') from public.flight_review_records r where r.id=p_id;
$$;
revoke all on function private.review_ack_fingerprint(uuid) from public,anon,authenticated,service_role;

-- Lock the review so simultaneous saves cannot issue duplicate emails.
create function public.prepare_review_acknowledgement(p_review_id uuid,p_token_hash text) returns jsonb
language plpgsql security definer set search_path=public,private,pg_temp as $$
declare r public.flight_review_records%rowtype; t public.review_acknowledgement_tokens%rowtype; fingerprint text;
begin
  select * into r from public.flight_review_records where id=p_review_id for update;
  if not found or r.status not in ('completed','further_training_required') or r.candidate_ack
     or not coalesce((r.template_snapshot#>>'{review_configuration,candidate_ack_required}')::boolean,false) then
    return jsonb_build_object('skipped',true);
  end if;
  fingerprint:=private.review_ack_fingerprint(r.id);
  select * into t from public.review_acknowledgement_tokens where review_record_id=r.id and superseded_at is null and used_at is null order by created_at desc limit 1;
  if found and t.record_fingerprint=fingerprint and t.expires_at>now() and t.send_error is null
    and (t.sent_at is not null or t.created_at>now()-interval '2 minutes') then
    return jsonb_build_object('duplicateSuppressed',true);
  end if;
  update public.review_acknowledgement_tokens set superseded_at=now() where review_record_id=r.id and superseded_at is null and used_at is null;
  insert into public.review_acknowledgement_tokens(review_record_id,token_hash,record_fingerprint)
    values(r.id,p_token_hash,fingerprint) returning * into t;
  return jsonb_build_object('id',t.id);
end $$;

create function public.get_review_acknowledgement(p_token text) returns jsonb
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
    'comments',r.reviewer_summary,'nextLesson',r.remedial_plan,'isFlightReview',true,
    'reviewType',r.template_snapshot->>'title','reviewResult',case when r.status='completed' then 'Completed' else 'Further training required' end,
    'sequenceResults',coalesce((select jsonb_agg(jsonb_build_object('code',i.code,'title',concat_ws(' — ',i.title,nullif(i.notes,'')),
      'competence',replace(i.result,'_',' ')) order by i.sort_order,i.id) from public.flight_review_record_items i where i.review_record_id=r.id),'[]'::jsonb)
  ) into result from public.flight_review_records r
    join public.users candidate on candidate.id=r.candidate_id left join public.users reviewer on reviewer.id=r.reviewer_user_id
    where r.id=t.review_record_id and r.status in ('completed','further_training_required') and not r.candidate_ack
      and coalesce((r.template_snapshot#>>'{review_configuration,candidate_ack_required}')::boolean,false);
  return coalesce(result,jsonb_build_object('valid',false,'error','This record no longer requires acknowledgement.'));
end $$;

create function public.acknowledge_review_with_token(p_token text,p_user_agent text default null) returns jsonb
language plpgsql security definer set search_path=public,private,extensions,pg_temp as $$
declare t public.review_acknowledgement_tokens%rowtype; r public.flight_review_records%rowtype; details jsonb;
begin
  if length(coalesce(p_token,''))<32 or length(p_token)>256 then return jsonb_build_object('success',false,'error','Invalid acknowledgement link'); end if;
  select * into t from public.review_acknowledgement_tokens where token_hash=encode(digest(p_token,'sha256'),'hex');
  if not found then return jsonb_build_object('success',false,'error','Invalid acknowledgement link'); end if;
  -- Same lock order as preparation, then recheck the token under the locks.
  select * into r from public.flight_review_records where id=t.review_record_id for update;
  perform 1 from public.review_acknowledgement_tokens where id=t.id for update;
  details:=public.get_review_acknowledgement(p_token);
  if not coalesce((details->>'valid')::boolean,false) then return jsonb_build_object('success',false,'error',details->>'error'); end if;
  update public.flight_review_records set candidate_ack=true,
    candidate_ack_name=(select coalesce(nullif(name,''),'Candidate') from public.users where id=r.candidate_id),candidate_ack_at=now()
    where id=r.id;
  update public.review_acknowledgement_tokens set used_at=now() where id=t.id;
  update public.review_acknowledgement_tokens set superseded_at=now() where review_record_id=r.id and id<>t.id and used_at is null and superseded_at is null;
  return jsonb_build_object('success',true,'recordId',r.id);
end $$;

revoke all on function public.prepare_review_acknowledgement(uuid,text),public.get_review_acknowledgement(text),public.acknowledge_review_with_token(text,text) from public,anon,authenticated,service_role;
grant execute on function public.prepare_review_acknowledgement(uuid,text) to service_role;
grant execute on function public.get_review_acknowledgement(text),public.acknowledge_review_with_token(text,text) to anon,authenticated,service_role;
insert into private.function_permission_manifest(signature,function_name,classification,allowed_roles,security_definer,fixed_search_path,rationale,reviewed_at) values
 ('public.prepare_review_acknowledgement(p_review_id uuid, p_token_hash text)','prepare_review_acknowledgement','service_worker',array['service_role'],true,true,'Atomic email claim after edge verifies staff and MFA.',current_date),
 ('public.get_review_acknowledgement(p_token text)','get_review_acknowledgement','anonymous_token_public',array['anon','authenticated','service_role'],true,true,'Expiring hashed token exposes only its unchanged submitted review.',current_date),
 ('public.acknowledge_review_with_token(p_token text, p_user_agent text)','acknowledge_review_with_token','anonymous_token_public',array['anon','authenticated','service_role'],true,true,'One-time token acknowledges only its unchanged submitted review.',current_date);
select private.assert_function_permission_manifest();
