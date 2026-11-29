\set ON_ERROR_STOP on
begin;
create schema private;
create schema extensions;
create extension pgcrypto with schema extensions;
create function private.assert_function_permission_manifest() returns void language sql as $$select$$;
create table private.function_permission_manifest(signature text,function_name text,classification text,allowed_roles text[],security_definer boolean,fixed_search_path boolean,rationale text,reviewed_at date);
create table public.users(id uuid primary key,name text);
create table public.flight_review_records(id uuid primary key,candidate_id uuid,reviewer_user_id uuid,external_examiner_name text,review_date date,template_snapshot jsonb,status text,candidate_ack boolean default false,candidate_ack_name text,candidate_ack_at timestamptz,aircraft_type text,registration text,flight_minutes int,ground_minutes int,reviewer_summary text,remedial_plan text);
create table public.flight_review_record_items(id uuid primary key,review_record_id uuid,code text,title text,notes text,result text,sort_order int);
\ir ../../supabase/migrations/20260918100000_review_acknowledgement_emails.sql
insert into users values('11111111-1111-4111-8111-111111111111','Candidate');
insert into flight_review_records(id,candidate_id,status,template_snapshot) values('22222222-2222-4222-8222-222222222222','11111111-1111-4111-8111-111111111111','draft','{"title":"RPC test","review_configuration":{"candidate_ack_required":true}}');
do $$
declare r uuid:='22222222-2222-4222-8222-222222222222'; token text:=repeat('a',64); token2 text:=repeat('b',64); claimed jsonb;
begin
 if not (prepare_review_acknowledgement(r,encode(extensions.digest(token,'sha256'),'hex'))->>'skipped')::boolean then raise exception 'Draft must not send'; end if;
 update flight_review_records set status='further_training_required' where id=r;
 claimed:=prepare_review_acknowledgement(r,encode(extensions.digest(token,'sha256'),'hex'));
 if claimed->>'id' is null then raise exception 'Further training outcome must send'; end if;
 if not (prepare_review_acknowledgement(r,repeat('c',64))->>'duplicateSuppressed')::boolean then raise exception 'Duplicate email not suppressed'; end if;
 if not (get_review_acknowledgement(token)->>'valid')::boolean then raise exception 'Valid link rejected'; end if;
 if (get_review_acknowledgement('incorrect')->>'valid')::boolean then raise exception 'Invalid link accepted'; end if;
 update review_acknowledgement_tokens set expires_at=now()-interval '1 day';
 if (get_review_acknowledgement(token)->>'valid')::boolean then raise exception 'Expired link accepted'; end if;
 update review_acknowledgement_tokens set expires_at=now()+interval '14 days';
 insert into flight_review_record_items values(gen_random_uuid(),r,'TEST','Test item','Changed notes','satisfactory',1);
 if (get_review_acknowledgement(token)->>'valid')::boolean then raise exception 'Changed checklist accepted'; end if;
 claimed:=prepare_review_acknowledgement(r,encode(extensions.digest(token2,'sha256'),'hex'));
 if claimed->>'id' is null then raise exception 'Revision must issue new link'; end if;
 if (get_review_acknowledgement(token)->>'valid')::boolean then raise exception 'Superseded link accepted'; end if;
 if not (acknowledge_review_with_token(token2)->>'success')::boolean then raise exception 'Acknowledgement failed'; end if;
 if (acknowledge_review_with_token(token2)->>'success')::boolean then raise exception 'Used link accepted'; end if;
 if not exists(select 1 from flight_review_records where id=r and candidate_ack and candidate_ack_name='Candidate' and status='further_training_required') then raise exception 'Acknowledgement did not preserve outcome'; end if;
 if not (prepare_review_acknowledgement(r,repeat('d',64))->>'skipped')::boolean then raise exception 'Acknowledged record must not send'; end if;
 if has_table_privilege('anon','review_acknowledgement_tokens','select') then raise exception 'Anonymous token table access'; end if;
 if has_function_privilege('authenticated','prepare_review_acknowledgement(uuid,text)','execute') then raise exception 'Client can bypass email sender'; end if;
end $$;
rollback;
