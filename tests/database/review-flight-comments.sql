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
alter table public.flight_review_records add column source_training_record_id uuid;
create table public.training_records(id uuid primary key,comments text);
create table public.training_lessons(id uuid primary key);
create table public.flight_logs(id uuid primary key);
\ir ../../supabase/migrations/20260918100000_review_acknowledgement_emails.sql
insert into users values('11111111-1111-4111-8111-111111111111','Candidate');
insert into flight_review_records(id,candidate_id,status,template_snapshot) values('22222222-2222-4222-8222-222222222222','11111111-1111-4111-8111-111111111111','draft','{"title":"RPC test","review_configuration":{"candidate_ack_required":true}}');
update flight_review_records set status='completed',reviewer_summary='Formal follow-up';
create temp table old_fingerprint as select id,private.review_ack_fingerprint(id) fingerprint from flight_review_records;
\ir ../../supabase/migrations/20261006030000_review_flight_comments.sql
do $$
declare r uuid:='22222222-2222-4222-8222-222222222222'; token text:=repeat('a',64); token2 text:=repeat('b',64); details jsonb;
begin
 if (select fingerprint from old_fingerprint where id=r) is distinct from private.review_ack_fingerprint(r) then raise exception 'Existing acknowledgement fingerprint changed'; end if;
 perform prepare_review_acknowledgement(r,encode(extensions.digest(token,'sha256'),'hex'));
 update flight_review_records set flight_comments='Navigation accurate. Discussed weather diversion options.' where id=r;
 if (get_review_acknowledgement(token)->>'valid')::boolean then raise exception 'Changed debrief must invalidate old acknowledgement'; end if;
 perform prepare_review_acknowledgement(r,encode(extensions.digest(token2,'sha256'),'hex'));
 details:=get_review_acknowledgement(token2);
 if not (details->>'valid')::boolean then raise exception 'New acknowledgement invalid'; end if;
 if details->>'comments'<>'Navigation accurate. Discussed weather diversion options.' then raise exception 'Debrief not persisted in acknowledgement'; end if;
 if details->>'formalFindings'<>'Formal follow-up' then raise exception 'Formal findings lost'; end if;
 update flight_review_records set flight_comments='' where id=r;
 if (select flight_comments from flight_review_records where id=r) is distinct from '' then raise exception 'Cannot clear debrief'; end if;
end $$;
rollback;
\echo Review flight comments persistence and acknowledgement checks passed.
