create table public.instructor_acknowledgement_tokens (
  id uuid primary key default gen_random_uuid(),
  review_record_id uuid not null references public.instructor_compliance_records(id) on delete cascade,
  token_hash text not null unique check(length(token_hash)=64),
  record_fingerprint text not null,
  expires_at timestamptz not null default now()+interval '14 days',
  created_at timestamptz not null default now(),
  acknowledged_name text, acknowledged_user_agent text,
  used_at timestamptz, superseded_at timestamptz, sent_at timestamptz, send_error text
);
create index on public.instructor_acknowledgement_tokens(review_record_id,created_at desc);
alter table public.instructor_acknowledgement_tokens enable row level security;
revoke all on public.instructor_acknowledgement_tokens from public,anon,authenticated;
grant all on public.instructor_acknowledgement_tokens to service_role;

create function private.instructor_ack_fingerprint(p_id uuid) returns text
language sql stable security definer set search_path=public,extensions,pg_temp as $$
  select encode(digest((to_jsonb(r)-array['updated_at'])::text,'sha256'),'hex') from public.instructor_compliance_records r where r.id=p_id;
$$;
revoke all on function private.instructor_ack_fingerprint(uuid) from public,anon,authenticated,service_role;

-- Lock the review so simultaneous saves cannot issue duplicate emails.
create function public.prepare_instructor_acknowledgement(p_review_id uuid,p_token_hash text) returns jsonb
language plpgsql security definer set search_path=public,private,pg_temp as $$
declare r public.instructor_compliance_records%rowtype; t public.instructor_acknowledgement_tokens%rowtype; fingerprint text;
begin
  select * into r from public.instructor_compliance_records where id=p_review_id for update;
  if not found or r.status not in ('completed','remedial_required') or r.voided_at is not null then
    return jsonb_build_object('skipped',true);
  end if;
  fingerprint:=private.instructor_ack_fingerprint(r.id);
  if exists(select 1 from public.instructor_acknowledgement_tokens where review_record_id=r.id and used_at is not null and record_fingerprint=fingerprint) then return jsonb_build_object('skipped',true); end if;
  select * into t from public.instructor_acknowledgement_tokens where review_record_id=r.id and superseded_at is null and used_at is null order by created_at desc limit 1;
  if found and t.record_fingerprint=fingerprint and t.expires_at>now() and t.send_error is null
    and (t.sent_at is not null or t.created_at>now()-interval '2 minutes') then
    return jsonb_build_object('duplicateSuppressed',true);
  end if;
  update public.instructor_acknowledgement_tokens set superseded_at=now() where review_record_id=r.id and superseded_at is null and used_at is null;
  insert into public.instructor_acknowledgement_tokens(review_record_id,token_hash,record_fingerprint)
    values(r.id,p_token_hash,fingerprint) returning * into t;
  return jsonb_build_object('id',t.id);
end $$;

create function public.get_instructor_acknowledgement(p_token text) returns jsonb
language plpgsql security definer set search_path=public,private,extensions,pg_temp as $$
declare t public.instructor_acknowledgement_tokens%rowtype; result jsonb;
begin
  if length(coalesce(p_token,''))<32 or length(p_token)>256 then return jsonb_build_object('valid',false,'error','Invalid review acknowledgement link'); end if;
  select * into t from public.instructor_acknowledgement_tokens where token_hash=encode(digest(p_token,'sha256'),'hex');
  if not found or t.used_at is not null or t.superseded_at is not null or t.expires_at<=now() then
    return jsonb_build_object('valid',false,'error','This review link has expired, been replaced or already been used.');
  end if;
  if t.record_fingerprint is distinct from private.instructor_ack_fingerprint(t.review_record_id) then
    return jsonb_build_object('valid',false,'error','This record has changed. Please ask your instructor for a new link.');
  end if;
  select jsonb_build_object('valid',true,'expiresAt',t.expires_at,'recordId',r.id,
    'studentName',candidate.name,'instructorName',reviewer.name,
    'courseTitle','Instructor reviews','lessonTitle',c.name,'lessonDate',r.check_date,
    'flightMinutes',r.flight_minutes,'groundMinutes',r.ground_minutes,
    'comments',concat_ws(E'\n\n',nullif(r.strengths,''),nullif(r.deficiencies,''),nullif(r.cfi_comments,'')),
    'nextLesson',r.development_plan,'isFlightReview',true,'reviewType',c.name,
    'reviewResult',replace(r.outcome,'_',' '),
    'sequenceResults',(select jsonb_agg(jsonb_build_object('code',i->>'code','title',i->>'title',
      'competence',replace(i->>'result','_',' '))) from jsonb_array_elements(r.checklist) i)
  ) into result from public.instructor_compliance_records r
    join public.users candidate on candidate.id=r.candidate_instructor_id
    join public.users reviewer on reviewer.id=r.examiner_cfi_id
    join public.instructor_compliance_courses c on c.id=r.course_id
    where r.id=t.review_record_id and r.status in ('completed','remedial_required') and r.voided_at is null;

  return coalesce(result,jsonb_build_object('valid',false,'error','This record no longer requires acknowledgement.'));
end $$;

create function public.acknowledge_instructor_with_token(p_token text,p_user_agent text default null) returns jsonb
language plpgsql security definer set search_path=public,private,extensions,pg_temp as $$
declare t public.instructor_acknowledgement_tokens%rowtype; r public.instructor_compliance_records%rowtype; details jsonb;
begin
  if length(coalesce(p_token,''))<32 or length(p_token)>256 then return jsonb_build_object('success',false,'error','Invalid acknowledgement link'); end if;
  select * into t from public.instructor_acknowledgement_tokens where token_hash=encode(digest(p_token,'sha256'),'hex');
  if not found then return jsonb_build_object('success',false,'error','Invalid acknowledgement link'); end if;
  -- Same lock order as preparation, then recheck the token under the locks.
  select * into r from public.instructor_compliance_records where id=t.review_record_id for update;
  perform 1 from public.instructor_acknowledgement_tokens where id=t.id for update;
  details:=public.get_instructor_acknowledgement(p_token);
  if not coalesce((details->>'valid')::boolean,false) then return jsonb_build_object('success',false,'error',details->>'error'); end if;
  update public.instructor_acknowledgement_tokens set used_at=now(), acknowledged_name=(select name from public.users where id=r.candidate_instructor_id), acknowledged_user_agent=left(p_user_agent,512) where id=t.id;
  update public.instructor_acknowledgement_tokens set superseded_at=now() where review_record_id=r.id and id<>t.id and used_at is null and superseded_at is null;
  return jsonb_build_object('success',true,'recordId',r.id);
end $$;

revoke all on function public.prepare_instructor_acknowledgement(uuid,text),public.get_instructor_acknowledgement(text),public.acknowledge_instructor_with_token(text,text) from public,anon,authenticated,service_role;
grant execute on function public.prepare_instructor_acknowledgement(uuid,text) to service_role;
grant execute on function public.get_instructor_acknowledgement(text),public.acknowledge_instructor_with_token(text,text) to anon,authenticated,service_role;
insert into private.function_permission_manifest(signature,function_name,classification,allowed_roles,security_definer,fixed_search_path,rationale,reviewed_at) values
 ('public.prepare_instructor_acknowledgement(p_review_id uuid, p_token_hash text)','prepare_instructor_acknowledgement','service_worker',array['service_role'],true,true,'Atomic email claim after edge verifies staff and MFA.',current_date),
 ('public.get_instructor_acknowledgement(p_token text)','get_instructor_acknowledgement','anonymous_token_public',array['anon','authenticated','service_role'],true,true,'Expiring hashed token exposes only its unchanged submitted review.',current_date),
 ('public.acknowledge_instructor_with_token(p_token text, p_user_agent text)','acknowledge_instructor_with_token','anonymous_token_public',array['anon','authenticated','service_role'],true,true,'One-time token acknowledges only its unchanged submitted review.',current_date);
select private.assert_function_permission_manifest();

create table public.instructor_acknowledgement_outbox (
 record_id uuid primary key references public.instructor_compliance_records(id) on delete cascade,
 created_at timestamptz not null default now(), sent_at timestamptz
);
alter table public.instructor_acknowledgement_outbox enable row level security;
revoke all on public.instructor_acknowledgement_outbox from public,anon,authenticated;
grant all on public.instructor_acknowledgement_outbox to service_role;
create function private.queue_instructor_acknowledgement() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if new.status in ('completed','remedial_required') and new.voided_at is null
    and (tg_op='INSERT' or old.status is distinct from new.status) then
   insert into public.instructor_acknowledgement_outbox(record_id) values(new.id)
   on conflict(record_id) do update set sent_at=null;
 end if;
 return new;
end $$;
revoke all on function private.queue_instructor_acknowledgement() from public,anon,authenticated,service_role;
create trigger queue_instructor_acknowledgement after insert or update of status
on public.instructor_compliance_records for each row execute function private.queue_instructor_acknowledgement();
create function private.dispatch_instructor_acknowledgements() returns void
language plpgsql security definer set search_path=public,vault,net,pg_temp as $$
declare secret text; pending record;
begin
 select decrypted_secret into secret from vault.decrypted_secrets where name='notification_push_worker_secret' limit 1;
 if nullif(secret,'') is null then return; end if;
 for pending in select o.record_id from public.instructor_acknowledgement_outbox o
 join public.instructor_compliance_records r on r.id=o.record_id
 where o.sent_at is null and r.status in ('completed','remedial_required') and r.voided_at is null
 order by o.created_at limit 20 loop
 perform net.http_post(url:='https://kcfjnpngnouyvcuvfleu.supabase.co/functions/v1/send-instructor-acknowledgement',
 headers:=jsonb_build_object('Content-Type','application/json','X-Push-Worker-Secret',secret),
 body:=jsonb_build_object('reviewRecordId',pending.record_id),timeout_milliseconds:=30000);
 end loop;
end $$;
revoke all on function private.dispatch_instructor_acknowledgements() from public,anon,authenticated,service_role;
select cron.schedule('instructor-acknowledgement-retry','*/5 * * * *','select private.dispatch_instructor_acknowledgements();');
