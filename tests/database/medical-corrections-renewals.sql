-- Disposable PostgreSQL integration test; no real members or provider calls.
\set ON_ERROR_STOP on
begin;
create schema auth;
create schema private;
create function auth.uid() returns uuid language sql stable as $$select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid$$;
create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}'::jsonb)$$;
create function auth.role() returns text language sql stable as $$select auth.jwt()->>'role'$$;
create table users(id uuid primary key,role text,date_of_birth date,name text);
create table students(id uuid primary key references users(id),medical_type text,medical_expiry date,date_of_birth date);
create table user_roles(user_id uuid,role text);
create table student_documents(id uuid primary key,student_id uuid);
create table training_syllabus_settings(medical_types jsonb);
create table training_courses(id uuid primary key,medical_requirement_mode text,medical_requirement_age integer);
create table student_course_enrolments(student_id uuid,course_id uuid,status text);
create table aircraft(id uuid primary key,registration text);
create table organisation_settings(timezone text);
create table safety_compliance_settings(auto_block_expired_medical boolean);
create table bookings(id uuid primary key default gen_random_uuid(),student_id uuid,instructor_id uuid,aircraft_id uuid,start_time timestamptz,end_time timestamptz,private_aircraft_registration text,status text,deleted_at timestamptz,is_guest_booking boolean,booking_kind text,payment_type text,notes text,has_conflict boolean,flight_logged boolean,flight_type_id uuid,trial_flight_voucher_id uuid,guest_name text,guest_email text,guest_phone text,recurrence_series_id uuid,recurrence_occurrence_index integer,recurrence_occurrence_count integer,recurrence_notifications_finalised_at timestamptz,private_aircraft_type text);
create function current_user_has_staff_role() returns boolean language sql stable security definer set search_path=public as $$select exists(select 1 from users where id=auth.uid() and role='admin')$$;
create function current_user_has_full_portal_access() returns boolean language sql stable as $$select auth.uid() is not null$$;
create table private.function_permission_manifest(signature text,function_name text,classification text,allowed_roles text[],security_definer boolean,fixed_search_path boolean,rationale text,reviewed_at date);
create function private.assert_function_permission_manifest() returns void language plpgsql as $$begin return;end$$;
grant usage on schema public,auth to authenticated;
grant select on users,students,student_documents to authenticated;
insert into users values('00000000-0000-0000-0000-000000000001','pilot','2000-01-01','Fixture'),('00000000-0000-0000-0000-000000000002','pilot','2000-01-01','Fixture'),('00000000-0000-0000-0000-000000000003','student','2000-01-01','Fixture'),('00000000-0000-0000-0000-000000000004','pilot','2000-01-01','Fixture'),('00000000-0000-0000-0000-000000000009','admin','1980-01-01','Staff');
insert into training_syllabus_settings values('[{"id":"casa-class-2","name":"CASA Class 2","validityMode":"expiry_date","isActive":true},{"id":"raaus-medical-declaration","name":"RAAus Medical Declaration","validityMode":"until_age","validUntilAge":75,"isActive":true},{"id":"custom","name":"Custom medical","validityMode":"until_age","validUntilAge":70,"acceptedOperations":["raaus_pilot"],"isActive":true}]');
insert into students values('00000000-0000-0000-0000-000000000001','CASA Class 2','2025-01-01','2000-01-01'),('00000000-0000-0000-0000-000000000002','RAAus Medical Declaration',null,'2000-01-01'),('00000000-0000-0000-0000-000000000003',null,'2027-01-01','2000-01-01'),('00000000-0000-0000-0000-000000000004','Custom medical',null,'2000-01-01');
\ir ../../supabase/migrations/20260910100000_member_medical_records.sql

alter table training_syllabus_settings add column licence_medical_requirements jsonb default '{"raaus pilot certificate":{"required":true,"acceptedMedicalTypeIds":["raaus-medical-declaration"],"instructorMedicalTypeIds":[]}}';
insert into users values('00000000-0000-0000-0000-000000000005','pilot','1950-01-01','Older fixture');
insert into student_documents values('00000000-0000-0000-0000-000000000015','00000000-0000-0000-0000-000000000005'),('00000000-0000-0000-0000-000000000016','00000000-0000-0000-0000-000000000001');
insert into member_medicals(user_id,type_id,medical_type,review_due_on,status,accepted_operations) values('00000000-0000-0000-0000-000000000002','casa-class-2','CASA Class 2','2030-01-01','pending',array['casa_private']);
\ir ../../supabase/migrations/20260912030000_self_service_medicals.sql

\ir ../../supabase/migrations/20261015100000_medical_corrections_and_renewals.sql

select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000005","role":"authenticated","aal":"aal1"}',true);
set local role authenticated;
do $$declare r member_medicals; rr member_medicals; old member_medicals; payload jsonb; n int;begin
 payload:='{"user_id":"00000000-0000-0000-0000-000000000005","type_id":"raaus-medical-declaration","expires_on":"2030-01-01","document_id":"00000000-0000-0000-0000-000000000015","request_id":"00000000-0000-0000-0000-000000000101"}';
 r:=save_member_medical(payload);
 rr:=save_member_medical(payload);
 assert r.id=rr.id,'Same save request returns same record';
 assert r.review_state='pending' and r.verified_at is null,'Evidence enters review without invented verification';
 assert (select count(*) from member_medical_audit where medical_id=r.id)=1,'Retry must not append duplicate audit';
 begin perform save_member_medical(payload-'request_id');raise exception 'TEST duplicate accepted';exception when others then if sqlerrm like 'TEST%' then raise;end if;end;
 begin perform save_member_medical(payload||'{"expires_on":"2031-01-01"}');raise exception 'TEST reused token with changes accepted';exception when others then if sqlerrm like 'TEST%' then raise;end if;end;
 begin perform save_member_medical(to_jsonb(r)||'{"review_action":"approve"}');raise exception 'TEST owner approved';exception when others then if sqlerrm like 'TEST%' then raise;end if;end;
 begin perform save_member_medical(to_jsonb(r)||'{"user_id":"00000000-0000-0000-0000-000000000001"}');raise exception 'TEST foreign write';exception when others then if sqlerrm like 'TEST%' then raise;end if;end;
 old:=r;
 r:=save_member_medical(to_jsonb(r)||'{"expires_on":"2030-02-01","restrictions":"Date corrected"}');
 assert r.id=old.id and r.updated_at<>old.updated_at,'Correction updates existing medical with new version';
 assert exists(select 1 from member_medical_audit where medical_id=r.id and before_record->>'expires_on'='2030-01-01' and after_record->>'expires_on'='2030-02-01'),'Before and after kept';
 begin perform save_member_medical(to_jsonb(old));raise exception 'TEST stale update';exception when others then if sqlerrm like 'TEST%' then raise;end if;end;
 payload:=(to_jsonb(r)-'id'-'updated_at')||jsonb_build_object('replaces_id',r.id,'replaces_updated_at',r.updated_at);
 begin perform save_member_medical(payload);raise exception 'TEST unchanged expiry renewal';exception when others then if sqlerrm like 'TEST%' then raise;end if;end;
 rr:=save_member_medical(payload||'{"expires_on":"2031-01-01","request_id":"00000000-0000-0000-0000-000000000102"}');
 assert rr.supersedes_id=r.id and rr.id<>r.id,'Renewal references old medical';
 assert (select status from member_medicals where id=r.id)='superseded','Old medical archived atomically';
 assert (select document_id from member_medicals where id=r.id)=r.document_id,'Old evidence kept';
 assert exists(select 1 from member_medical_audit where medical_id=r.id and action='replaced_by_renewal' and before_record->>'status'='active'),'Renewal keeps prior status';
 assert (select count(*) from member_medicals where user_id=r.user_id and status='active')=1,'Exactly one current record';
 begin perform save_member_medical(to_jsonb(r)||'{"status":"active"}');raise exception 'TEST archived reactivation';exception when others then if sqlerrm like 'TEST%' then raise;end if;end;
end $$;
reset role;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000009","role":"authenticated","aal":"aal2"}',true);
set local role authenticated;
do $$declare r member_medicals;begin
 select * into strict r from member_medicals where user_id='00000000-0000-0000-0000-000000000005' and status='active';
 r:=save_member_medical(to_jsonb(r)||'{"review_action":"approve"}');
 assert r.review_state='approved' and r.verified_by=auth.uid() and r.verified_at is not null,'Staff approval recorded';
 r:=save_member_medical(to_jsonb(r)||'{"expires_on":"2031-02-01"}');
 assert r.review_state='pending' and r.verified_at is null and r.verified_by is null,'Correcting verified details requires review again';
 begin perform save_member_medical(to_jsonb(r)||'{"review_action":"request_correction","review_note":""}');raise exception 'TEST no explanation';exception when others then if sqlerrm like 'TEST%' then raise;end if;end;
 r:=save_member_medical(to_jsonb(r)||'{"review_action":"request_correction","review_note":"Please check expiry"}');
 assert r.review_state='changes_requested' and r.review_note='Please check expiry','Correction request visible';
 assert (assess_member_medicals(r.user_id,'2026-10-15','raaus_pilot')->>'eligible')::boolean,'Review status is separate from eligibility';
end $$;
reset role;
do $$declare n int;begin
 select count(*) into n from member_medicals where user_id='00000000-0000-0000-0000-000000000002';
 update students set medical_expiry='2031-01-01' where id='00000000-0000-0000-0000-000000000002';
 assert (select count(*) from member_medicals where user_id='00000000-0000-0000-0000-000000000002')=n,'Legacy profile save cannot create duplicate';
end $$;
rollback;
\echo Medical corrections, renewals, retries, permissions and audit assertions passed
