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

alter table aircraft add column required_licence_types text[] not null default '{}', add column required_licence_all_types text[] not null default '{}';
alter table training_courses add column completion_licence_type text;
create table licences(id uuid primary key default gen_random_uuid(),student_id uuid,type text,is_active boolean default true,verification_status text default 'verified',date_obtained date,expiry_date date);
\ir ../../supabase/migrations/20260910120000_licence_medical_requirements.sql
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000009","role":"authenticated","aal":"aal2"}',true);
insert into licences(student_id,type) values
('00000000-0000-0000-0000-000000000002','RAAus Pilot Certificate'),
('00000000-0000-0000-0000-000000000002','CASA Private Pilot Licence (PPL)'),
('00000000-0000-0000-0000-000000000001','RAAus Pilot Certificate');
insert into aircraft(id,registration,required_licence_all_types) values('10000000-0000-0000-0000-000000000001','24-1234',array['RAAus Pilot Certificate']);
insert into aircraft(id,registration,required_licence_types) values('10000000-0000-0000-0000-000000000002','VH-ABC',array['CASA Private Pilot Licence (PPL)','CASA Commercial Pilot Licence (CPL)']);
insert into aircraft(id,registration) values('00000000-0000-4000-8000-000000000001','Private aircraft');
do $$
declare u uuid:='00000000-0000-0000-0000-000000000002'; a uuid:='10000000-0000-0000-0000-000000000001'; b bookings; r member_medicals;
begin
 assert (select count(*)=4 from member_medicals),'Migration preserves existing evidence';
 assert (select count(*)=4 from member_medical_audit),'No medical history rewritten';
 assert (private.assess_aircraft_licences(u,a,'2026-09-10','2026-09-10')->>'eligible')::boolean,'RAAus valid';
 assert not (private.assess_aircraft_licences(u,'10000000-0000-0000-0000-000000000002','2026-09-10','2026-09-10')->>'eligible')::boolean,'RAAus medical cannot clear PPL';
 assert not (private.assess_aircraft_licences(u,a,'2026-09-10','2026-09-10',true)->>'eligible')::boolean,'Pilot declaration cannot clear instruction';
 assert not (private.assess_aircraft_licences(u,a,'2074-12-31','2075-01-01')->>'eligible')::boolean,'Age boundary applies during flight';
 update licences set verification_status='pending' where student_id=u and type='RAAus Pilot Certificate';
 assert not (private.assess_aircraft_licences(u,a,'2026-09-10','2026-09-10')->>'eligible')::boolean,'Pending licence cannot clear access';
 update licences set verification_status='verified',expiry_date='2026-09-10' where student_id=u and type='RAAus Pilot Certificate';
 assert not (private.assess_aircraft_licences(u,a,'2026-09-10','2026-09-11')->>'eligible')::boolean,'Licence must remain current through end';
 update licences set expiry_date=null where student_id=u;
 insert into bookings(student_id,aircraft_id,start_time,end_time,status,booking_kind,medical_operation) values(u,a,now()+interval '1 day',now()+interval '1 day 1 hour','confirmed','flight','casa_class1') returning * into b;
 assert b.medical_operation is null,'Obsolete framework ignored';
 assert (public.check_booking_medicals(b.id,false)->'pilot'->>'eligible')::boolean,'Recheck uses licence requirements';
 begin
   update bookings set aircraft_id='10000000-0000-0000-0000-000000000002' where id=b.id;
   raise exception 'Aircraft licence medical mismatch accepted';
 exception when others then assert sqlerrm like 'Pilot licence/medical:%',sqlerrm;end;
 r:=save_member_medical(jsonb_build_object('user_id',u,'type_id','casa-class-2','issued_on','2026-01-01','expires_on','2035-01-01','status','verified'));
 assert (private.assess_aircraft_licences(u,'10000000-0000-0000-0000-000000000002','2026-09-10','2026-09-10')->>'eligible')::boolean,'Any accepted licence with its medical suffices';
 update aircraft set required_licence_all_types=array['RAAus Pilot Certificate','CASA Commercial Pilot Licence (CPL)'] where id=a;
 assert not (private.assess_aircraft_licences(u,a,'2026-09-10','2026-09-10')->>'eligible')::boolean,'All licences really required';
 update aircraft set required_licence_all_types=array['RAAus Pilot Certificate'] where id=a;
 insert into bookings(student_id,instructor_id,aircraft_id,start_time,end_time,status,booking_kind) values('00000000-0000-0000-0000-000000000003',u,a,now()+interval '1 day',now()+interval '1 day 1 hour','confirmed','flight');
 assert (private.assess_aircraft_licences(u,'00000000-0000-4000-8000-000000000001','2026-09-10','2026-09-10',true,'24-1234')->>'eligible')::boolean,'Private aircraft uses inferred licence family';
 assert not (private.assess_aircraft_licences(u,'00000000-0000-4000-8000-000000000001','2026-09-10','2026-09-10',true,'N123AB')->>'eligible')::boolean,'Unknown private family requires review';

 -- Supervised training still honours a course requirement without a course award licence.
 insert into training_courses(id,medical_requirement_mode) values('20000000-0000-0000-0000-000000000001','required');
 insert into student_course_enrolments values('00000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000001','active');
 begin
   insert into bookings(student_id,instructor_id,aircraft_id,start_time,end_time,status,booking_kind) values('00000000-0000-0000-0000-000000000003',u,a,now()+interval '1 day',now()+interval '1 day 1 hour','confirmed','flight');
   raise exception 'Course medical requirement bypassed';
 exception when others then assert sqlerrm like 'Pilot licence/medical:%',sqlerrm;end;
 perform save_member_medical(jsonb_build_object('user_id','00000000-0000-0000-0000-000000000003','type_id','casa-class-2','issued_on','2026-01-01','expires_on','2035-01-01','status','verified'));
 insert into bookings(student_id,instructor_id,aircraft_id,start_time,end_time,status,booking_kind) values('00000000-0000-0000-0000-000000000003',u,a,now()+interval '1 day',now()+interval '1 day 1 hour','confirmed','flight');
 assert not (private.assess_licence_medical(u,'CASA Private Pilot Licence (PPL)','2035-01-01','2035-01-02')->>'eligible')::boolean,'Medical must cover flight end';
 update training_syllabus_settings set licence_medical_requirements=jsonb_set(licence_medical_requirements,'{casa private pilot licence (ppl),required}','false');
 assert (private.assess_licence_medical(u,'CASA Private Pilot Licence (PPL)','2035-01-01','2035-01-02')->>'eligible')::boolean,'Explicit no-medical rule respected';
 update training_syllabus_settings set licence_medical_requirements=jsonb_set(licence_medical_requirements,'{casa private pilot licence (ppl),required}','true');
 update member_medicals set status='pending' where id=r.id;
 assert (private.assess_aircraft_licences(u,a,'2026-09-10','2026-09-10')->>'eligible')::boolean,'Pending CASA leaves RAAus intact';
 assert not (private.assess_aircraft_licences(u,'10000000-0000-0000-0000-000000000002','2026-09-10','2026-09-10')->>'eligible')::boolean,'Pending medical cannot clear PPL';
 update member_medicals set status='suspended' where id=r.id;
 assert not (public.check_booking_medicals(b.id,false)->'pilot'->>'eligible')::boolean,'Preflight detects restriction added since booking';
end $$;

-- Rehearse the operation-specific rule on the current medical workflow.
alter table aircraft add column max_weight numeric;
alter table bookings add column booking_purpose text default 'standard';
\ir ../../supabase/migrations/20260912030000_self_service_medicals.sql
\ir ../../supabase/migrations/20261016093000_defer_private_booking_licence_classification.sql
\ir ../../supabase/migrations/20261204090000_casa_class_two_booking_operations.sql
do $$
declare
  pilot uuid:='00000000-0000-0000-0000-000000000004';
  student uuid:='00000000-0000-0000-0000-000000000003';
  archer uuid:='10000000-0000-0000-0000-000000000002';
  certificate uuid;
  b bookings;
  s timestamptz:='2026-12-04 10:00+11';
  e timestamptz:='2026-12-04 11:00+11';
begin
  insert into licences(student_id,type) values(pilot,'CASA Commercial Pilot Licence (CPL)');
  insert into member_medicals(user_id,type_id,medical_type,status,expires_on,validity_mode)
  values(pilot,'casa-class-2','CASA Class 2','active','2035-01-01','expiry_date') returning id into certificate;
  update aircraft set max_weight=1157 where id=archer;
  b.student_id:=pilot;
  b.aircraft_id:=archer;
  b.booking_kind:='flight';
  b.booking_purpose:='standard';

  assert not (private.booking_licence_medical_results(b,s,e)->'pilot'->>'eligible')::boolean, 'Unclassified booking must retain the CPL Class 1 check';
  b.medical_operation:='casa_private_class2';
  assert (private.booking_licence_medical_results(b,s,e)->'pilot'->>'eligible')::boolean, 'PPL privileges accept CPL and Class 2';
  assert (private.booking_licence_medical_results(b,'2027-06-01 10:00+10','2027-06-01 11:00+10')->'pilot'->>'eligible')::boolean, 'Private privileges do not use the training exemption sunset';
  b.student_id:=student;
  b.instructor_id:=pilot;
  assert not (private.booking_licence_medical_results(b,s,e)->'instructor'->>'eligible')::boolean, 'Private confirmation cannot be used for instructor privileges';
  b.medical_operation:='casa_dual_class2';
  assert (private.booking_licence_medical_results(b,s,e)->'instructor'->>'eligible')::boolean, 'Confirmed dual training accepts CPL and Class 2';
  assert (private.booking_licence_medical_results(b,'2027-05-31 10:00+10','2027-05-31 11:00+10')->'instructor'->>'eligible')::boolean, 'Last day of the exemption is included';
  assert not (private.booking_licence_medical_results(b,'2027-05-31 23:30+10','2027-06-01 00:30+10')->'instructor'->>'eligible')::boolean, 'Dual exemption must cover the whole flight';

  b.booking_purpose:='trial_flight';
  assert not (private.booking_licence_medical_results(b,s,e)->'instructor'->>'eligible')::boolean, 'Trial bookings cannot use this confirmation';
  b.booking_purpose:='external_flight_test';
  assert not (private.booking_licence_medical_results(b,s,e)->'instructor'->>'eligible')::boolean, 'External flight tests cannot use this confirmation';
  b.booking_purpose:='standard';
  b.is_guest_booking:=true;
  assert not (private.booking_licence_medical_results(b,s,e)->'instructor'->>'eligible')::boolean, 'Guest bookings cannot use this confirmation';
  b.is_guest_booking:=false;
  update aircraft set max_weight=8618 where id=archer;
  assert not (private.booking_licence_medical_results(b,s,e)->'instructor'->>'eligible')::boolean, 'The weight limit is exclusive';
  update aircraft set max_weight=null where id=archer;
  assert (private.booking_licence_medical_results(b,s,e)->'instructor'->>'eligible')::boolean, 'Recorded confirmation supplies weight eligibility when omitted from the fleet profile';
  update licences set verification_status='pending' where student_id=pilot;
  assert not (private.booking_licence_medical_results(b,s,e)->'instructor'->>'eligible')::boolean, 'Unverified CPL does not qualify';
  update licences set verification_status='verified' where student_id=pilot;
  update member_medicals set expires_on='2026-12-03' where id=certificate;
  assert not (private.booking_licence_medical_results(b,s,e)->'instructor'->>'eligible')::boolean, 'Expired Class 2 does not qualify';
  update member_medicals set expires_on='2035-01-01',status='suspended' where id=certificate;
  assert not (private.booking_licence_medical_results(b,s,e)->'instructor'->>'eligible')::boolean, 'Restrictions still block';
  update member_medicals set status='active' where id=certificate;

  insert into bookings(student_id,instructor_id,aircraft_id,start_time,end_time,status,booking_kind,medical_operation)
  values(student,pilot,archer,least(s,now()-interval '2 hours'),least(e,now()-interval '1 hour'),
    'confirmed','flight','casa_dual_class2') returning * into b;
  assert b.medical_operation='casa_dual_class2', 'Save trigger retains the confirmation';
  assert (b.medical_eligibility_snapshot->'instructor'->>'eligible')::boolean, 'Save trigger uses the same rule';
  update bookings set medical_operation=null where id=b.id returning * into b;
  assert b.medical_operation is null, 'Removing confirmation clears the saved operation';
  assert not (b.medical_eligibility_snapshot->'instructor'->>'eligible')::boolean, 'Removing confirmation recomputes the booking assessment';
end $$;

\ir ../../supabase/migrations/20261204100000_automatic_class_two_for_vh_biu.sql
do $$
declare
  pilot uuid:='00000000-0000-0000-0000-000000000004';
  student uuid:='00000000-0000-0000-0000-000000000003';
  archer uuid:='10000000-0000-0000-0000-000000000002';
  b bookings;
  starts timestamptz:='2027-05-01 10:00+10';
  ends timestamptz:='2027-05-01 11:00+10';
begin
  b.aircraft_id:=archer;
  b.student_id:=pilot;
  b.booking_kind:='flight';
  b.booking_purpose:='standard';
  assert private.casa_class2_booking_operation(b) is null, 'Other aircraft still require explicit confirmation';

  update aircraft set registration='VH-BIU',max_weight=0 where id=archer;
  assert private.casa_class2_booking_operation(b)='casa_private_class2', 'VH-BIU applies the private pathway automatically';
  assert (private.booking_licence_medical_results(b,starts,ends)->'pilot'->>'eligible')::boolean, 'VH-BIU accepts a valid CPL and Class 2 for a private flight';

  b.student_id:=student;
  b.instructor_id:=pilot;
  assert (private.booking_licence_medical_results(b,starts,ends)->'instructor'->>'eligible')::boolean, 'VH-BIU accepts Class 2 for qualifying dual lessons';
  assert public.check_vh_biu_series_medicals(archer,student,pilot,array[starts,starts+interval '7 days'],3600),
    'Class 2 covers a series before the dual exemption ends';
  assert not public.check_vh_biu_series_medicals(archer,student,pilot,array[starts,'2027-06-01 10:00+10'::timestamptz],3600),
    'A Class 2 series crossing the exemption boundary is rejected before creating occurrences';
  insert into member_medicals(user_id,type_id,medical_type,status,expires_on,validity_mode)
  values(pilot,'casa-class-1','CASA Class 1','active','2035-01-01','expiry_date');
  assert public.check_vh_biu_series_medicals(archer,student,pilot,array[starts,'2027-06-01 10:00+10'::timestamptz],3600),
    'A series crossing the boundary can proceed with a valid Class 1';
  delete from member_medicals where user_id=pilot and type_id='casa-class-1';
  assert not has_function_privilege('anon','public.check_vh_biu_series_medicals(uuid,uuid,uuid,timestamptz[],integer)','EXECUTE'),
    'Anonymous users cannot check a medical series';
  assert not (private.booking_licence_medical_results(b,'2027-06-01 10:00+10','2027-06-01 11:00+10')->'instructor'->>'eligible')::boolean,
    'Automatic dual selection still respects the exemption expiry';
  b.booking_purpose:='trial_flight';
  assert private.casa_class2_booking_operation(b) is null, 'Trial flights remain excluded';
  b.booking_purpose:='standard';
  b.is_guest_booking:=true;
  assert private.casa_class2_booking_operation(b) is null, 'Guest bookings remain excluded';
  b.is_guest_booking:=false;
  update aircraft set max_weight=8618 where id=archer;
  assert private.casa_class2_booking_operation(b) is null, 'Automatic selection still respects the weight limit';
  update aircraft set max_weight=0 where id=archer;

  insert into bookings(student_id,instructor_id,aircraft_id,start_time,end_time,status,booking_kind)
  values(student,pilot,archer,starts,ends,'confirmed','flight') returning * into b;
  assert b.medical_operation='casa_dual_class2', 'The save trigger records the operation without a client flag';
  assert (b.medical_eligibility_snapshot->'instructor'->>'eligible')::boolean, 'The saved booking uses the same medical check';
  update member_medicals set expires_on='2027-04-30' where user_id=pilot and type_id='casa-class-2';
  assert not (private.booking_licence_medical_results(b,starts,ends)->'instructor'->>'eligible')::boolean, 'An expired Class 2 still fails';
end $$;

\ir ../../supabase/migrations/20261204110000_automatic_fleet_medical_matching.sql
do $$
declare
  pilot uuid:='00000000-0000-0000-0000-000000000004';
  student uuid:='00000000-0000-0000-0000-000000000003';
  vh uuid:='10000000-0000-0000-0000-000000000002';
  raaus uuid:='10000000-0000-0000-0000-000000000001';
  private_aircraft uuid:='00000000-0000-4000-8000-000000000001';
  starts timestamptz:='2027-05-15 10:00+10';
  ends timestamptz:='2027-05-15 11:00+10';
  b bookings;
  certificate uuid;
  saved_medical member_medicals;
begin
  -- A member's own upload stores the operations from the definition.
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000003","role":"authenticated","aal":"aal1"}',true);
  insert into student_documents(id,student_id) values('30000000-0000-0000-0000-000000000001',student);
  saved_medical:=public.save_member_medical(jsonb_build_object('user_id',student,'type_id','casa-rampc',
    'expires_on','2035-01-01','document_id','30000000-0000-0000-0000-000000000001',
    'accepted_operations',array['casa_class1']));
  assert saved_medical.accepted_operations=array['raaus_pilot','casa_private'], 'Self-service RAMPC saves the pilot operations';
  saved_medical:=public.save_member_medical(jsonb_build_object('user_id',student,'type_id','raaus-pilot-medical-med001',
    'expires_on','2035-01-01','document_id','30000000-0000-0000-0000-000000000001'));
  assert saved_medical.accepted_operations=array['raaus_pilot'], 'MED001 saves only the RAAus pilot operation';
  assert private.medical_operation_defaults('CASA Class 5')=array['casa_private'], 'New Class 5 uploads default to private CASA only';
  perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000009","role":"authenticated","aal":"aal2"}',true);

  update aircraft set registration='VH-JHS',
    required_licence_types=array['CASA Air Transport Pilot Licence (ATPL)'],max_weight=1157 where id=vh;
  insert into licences(student_id,type)
  values(pilot,'CASA Air Transport Pilot Licence (ATPL)'),(pilot,'CASA Private Pilot Licence (PPL)'),(pilot,'RAAus Pilot Certificate');
  insert into member_medicals(user_id,type_id,medical_type,status,expires_on,validity_mode)
  values(pilot,'casa-class-2','CASA Class 2','active','2035-01-01','expiry_date') returning id into certificate;

  b.aircraft_id:=vh;
  b.booking_kind:='flight';
  b.booking_purpose:='standard';
  b.student_id:=pilot;
  assert private.casa_class2_booking_operation(b)='casa_private_class2', 'Another VH aircraft needs no selection';
  assert (private.booking_licence_medical_results(b,starts,ends)->'pilot'->>'eligible')::boolean, 'ATPL with Class 2 can use private privileges';
  b.student_id:=student;
  b.instructor_id:=pilot;
  -- The earlier fixture enrolled this student in a course with its own medical requirement.
  delete from student_course_enrolments where student_id=student;
  assert (private.booking_licence_medical_results(b,starts,ends)->'instructor'->>'eligible')::boolean, 'Qualifying dual training accepts ATPL with Class 2';
  assert public.check_aircraft_series_medicals(vh,student,pilot,array[starts,starts+interval '7 days'],3600,null), 'Series preflight works on other aircraft';
  assert not public.check_aircraft_series_medicals(vh,student,pilot,array[starts,'2027-06-01 10:00+10'::timestamptz],3600,null), 'The dual exemption end date applies fleet-wide';
  b.aircraft_id:=private_aircraft;
  b.private_aircraft_registration:='VH-XYZ';
  assert private.casa_class2_booking_operation(b)='casa_dual_class2', 'A known private VH registration also needs no selection';
  b.private_aircraft_registration:=null;
  assert private.casa_class2_booking_operation(b) is null, 'Unknown aircraft registration is still deferred';
  b.aircraft_id:=vh;
  b.booking_purpose:='trial_flight';
  assert private.casa_class2_booking_operation(b) is null, 'Trial flights do not acquire the training exemption';

  b.booking_purpose:='standard';
  b.instructor_id:=null;
  b.student_id:=pilot;
  update aircraft set required_licence_types=array['CASA Private Pilot Licence (PPL)'] where id=vh;
  update member_medicals set type_id='casa-basic-class-2',medical_type='CASA Basic Class 2' where id=certificate;
  assert (private.booking_licence_medical_results(b,starts,ends)->'pilot'->>'eligible')::boolean, 'Basic Class 2 is accepted for standard private VH';
  b.aircraft_id:=raaus;
  assert (private.booking_licence_medical_results(b,starts,ends)->'pilot'->>'eligible')::boolean, 'Basic Class 2 is accepted for RAAus pilots';
  assert not (private.assess_aircraft_licences(pilot,raaus,starts::date,ends::date,true)->>'eligible')::boolean, 'Basic Class 2 cannot qualify an RAAus instructor';
  update member_medicals set type_id='casa-rampc',medical_type='CASA RAMPC' where id=certificate;
  assert (private.booking_licence_medical_results(b,starts,ends)->'pilot'->>'eligible')::boolean, 'RAMPC is accepted for RAAus pilots';
  b.aircraft_id:=vh;
  assert (private.booking_licence_medical_results(b,starts,ends)->'pilot'->>'eligible')::boolean, 'RAMPC is accepted for eligible VH weight';
  update aircraft set max_weight=1501 where id=vh;
  assert not (private.booking_licence_medical_results(b,starts,ends)->'pilot'->>'eligible')::boolean, 'RAMPC does not qualify a heavier VH aircraft';
  update member_medicals set type_id='casa-class-5',medical_type='CASA Class 5' where id=certificate;
  assert (private.booking_licence_medical_results(b,starts,ends)->'pilot'->>'eligible')::boolean, 'Class 5 is accepted for eligible private VH';
  b.booking_purpose:='external_flight_test';
  assert not (private.booking_licence_medical_results(b,starts,ends)->'pilot'->>'eligible')::boolean, 'Class 5 does not qualify an external flight test';
  b.booking_purpose:='standard';
  b.aircraft_id:=raaus;
  update training_syllabus_settings set licence_medical_requirements=jsonb_set(licence_medical_requirements,
    '{raaus pilot certificate,acceptedMedicalTypeIds}', '["casa-class-5","casa-class-3"]'::jsonb);
  assert not (private.booking_licence_medical_results(b,starts,ends)->'pilot'->>'eligible')::boolean, 'Class 5 cannot qualify an RAAus booking even if selected in settings';
  update member_medicals set type_id='casa-class-3',medical_type='CASA Class 3' where id=certificate;
  assert not (private.booking_licence_medical_results(b,starts,ends)->'pilot'->>'eligible')::boolean, 'ATC Class 3 cannot qualify an RAAus booking';
  assert not has_function_privilege('anon','public.check_aircraft_series_medicals(uuid,uuid,uuid,timestamptz[],integer,text)','EXECUTE'),
    'Anonymous users cannot call the series preflight';
end $$;

-- External checks use the actual solo-hire and billing triggers in this fixture.
alter table users add column is_active boolean default true, add column portal_access_scope text default 'full';
alter table aircraft add column is_archived boolean default false,
  add column required_endorsement_types text[] not null default '{}',
  add column required_endorsement_all_types text[] not null default '{}';
create table endorsements(student_id uuid,type text,is_active boolean,expiry_date date);
create table admin_audit_log(id uuid default gen_random_uuid(),occurred_at timestamptz default now(),
  actor_id uuid,action text,area text,table_name text,record_id text,record_label text,
  old_data jsonb,new_data jsonb,changed_fields text[],metadata jsonb,
  constraint admin_audit_log_action_check check(action in ('UPDATE','DELETE')));
create table aircraft_rates(id uuid default gen_random_uuid(),aircraft_id uuid,flight_type_id uuid,charge_type text,
  solo_rate numeric,dual_rate numeric,flat_surcharge numeric default 0,weekend_surcharge numeric default 0,updated_at timestamptz);
create table flight_types(id uuid primary key,name text,active boolean default true);
create table trial_flight_voucher_products(id uuid,flight_type_id uuid);
create table financial_operation_controls(id boolean,flight_invoicing_enabled boolean,flight_billing_enabled_at timestamptz);
create table xero_sync_queue(entity_id uuid,payload jsonb,status text);
create table flight_logs(id uuid primary key default gen_random_uuid(),booking_id uuid,student_id uuid,instructor_id uuid,aircraft_id uuid,flight_type_id uuid,
  start_time timestamptz,end_time timestamptz,flight_duration numeric,dual_time numeric,solo_time numeric,passengers integer,
  created_by uuid,created_at timestamptz default now(),training_record_status text default 'pending',
  financial_capture_suppressed boolean not null default false,calculated_cost numeric,total_cost numeric,payment_status text,payment_type text,
  flight_billing_choice text,declared_topup jsonb,charge_split jsonb,xero_invoice_id text,xero_payment_id text,xero_sync_status text,
  stripe_checkout_session_id text,is_test_mode boolean,stripe_mode text,private_aircraft_registration text,private_aircraft_type text);
create table training_records(flight_log_id uuid,booking_id uuid);
create table account_transactions(flight_log_id uuid,amount numeric);
create function public.current_user_is_admin() returns boolean language sql stable as $$select public.current_user_has_staff_role()$$;
create function public.queue_xero_flight_invoice_sync() returns trigger language plpgsql as $$begin return new; end$$;
create function private.queue_scoped_flight_billing() returns trigger language plpgsql as $$begin return new; end$$;
create trigger queue_xero_flight_invoice_sync_trigger before insert or update on flight_logs for each row execute function public.queue_xero_flight_invoice_sync();
create trigger queue_scoped_flight_billing after insert or update on flight_logs for each row execute function private.queue_scoped_flight_billing();
-- The external instructor migration replaces the existing solo-hire function and trigger.
create function public.enforce_aircraft_solo_hire_qualifications() returns trigger language plpgsql as $$begin return new; end$$;
create trigger enforce_aircraft_solo_hire_qualifications_trigger
before insert or update of student_id,instructor_id,aircraft_id,deleted_at on bookings
for each row execute function public.enforce_aircraft_solo_hire_qualifications();
\ir ../../supabase/migrations/20261127090000_aircraft_temporary_levies.sql
\ir ../../supabase/migrations/20261207082517_fix_aircraft_levy_voucher_exemptions.sql
\ir ../../supabase/migrations/20261209062627_flight_second_payer.sql
create trigger aa_prepare_scoped_flight_billing before insert or update on flight_logs
  for each row execute function private.prepare_scoped_flight_billing();
alter table bookings add column ground_session_logged boolean, add column supervising_instructor_id uuid,
  add column casual_contact_id uuid, add column location text, add column location_id uuid, add column duty_override_reason text,
  add column membership_override_reason text, add column updated_at timestamptz;
alter table organisation_settings add column updated_at timestamptz;
create table ground_session_logs(booking_id uuid);
create table senior_instructor_authorisations(instructor_id uuid,is_active boolean);
create table notifications(user_id uuid,type text,title text,message text,booking_id uuid,metadata jsonb,is_read boolean);
create function public.promote_available_resource_waitlist() returns void language plpgsql as $$begin return; end$$;
\ir ../../supabase/migrations/20260910110000_recurring_booking_medical_framework.sql
\ir ../../supabase/migrations/20261214020552_external_instructor_flight_checks.sql

do $$
declare
  student uuid:='00000000-0000-0000-0000-000000000003';
  staff uuid:='00000000-0000-0000-0000-000000000009';
  payer uuid:='00000000-0000-0000-0000-000000000004';
  archer uuid:='10000000-0000-0000-0000-000000000002';
  payg uuid:=gen_random_uuid();
  shared_check uuid;
  series_id uuid:=gen_random_uuid();
  series_anchor bookings;
  b bookings;
  l flight_logs;
begin
  perform set_config('request.jwt.claims',jsonb_build_object('sub',student,'role','authenticated')::text,true);
  begin
    insert into bookings(student_id,aircraft_id,start_time,end_time,status,external_instructor_name)
      values(student,archer,now()+interval '1 day',now()+interval '25 hours','confirmed','Alex Smith');
    raise exception 'A student could name their own instructor';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claims',jsonb_build_object('sub',staff,'role','authenticated','aal','aal2')::text,true);
  insert into bookings(student_id,aircraft_id,start_time,end_time,status,booking_kind,external_instructor_name)
    values(student,archer,now()+interval '1 day',now()+interval '25 hours','confirmed','flight',E' Alex\tSmith  ') returning * into b;
  assert b.external_instructor_name='Alex Smith' and b.instructor_id is null;
  assert (public.check_booking_medicals(b.id,false)->'pilot'->>'eligible')::boolean;
  assert b.medical_operation is null;
  begin
    update bookings set external_instructor_name=null where id=b.id;
    raise exception 'Removing instructor did not restore solo requirements';
  exception when others then assert sqlerrm like 'Pilot licence/medical:%',sqlerrm; end;

  perform set_config('request.jwt.claims',jsonb_build_object('sub',payer,'role','authenticated')::text,true);
  assert (select external_instructor_name is null from calendar_booking_public where id=b.id);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',student,'role','authenticated')::text,true);
  assert (select external_instructor_name='Alex Smith' from calendar_booking_public where id=b.id);
  begin
    update bookings set start_time=start_time+interval '1 hour',end_time=end_time+interval '1 hour' where id=b.id;
    raise exception 'Student changed the approved booking times';
  exception when insufficient_privilege then null; end;
  update bookings set status='cancelled' where id=b.id;
  begin
    update bookings set status='confirmed' where id=b.id;
    raise exception 'Student restored without staff approval';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claims',jsonb_build_object('sub',staff,'role','authenticated','aal','aal2')::text,true);
  update bookings set status='confirmed' where id=b.id;
  insert into financial_operation_controls values(true,true,now()-interval '1 day');
  insert into flight_types(id,name) values(payg,'PAYG');
  insert into aircraft_rates(aircraft_id,flight_type_id,charge_type,solo_rate,dual_rate) values(archer,payg,'tach',345,500);
  insert into aircraft_levies(aircraft_id,name,reason,amount,basis,starts_on,ends_on,flight_type_ids)
    values(archer,'Fuel levy','Fixture fuel levy',15,'hour',current_date-5,current_date+5,array[payg]);
  insert into flight_logs(booking_id,student_id,aircraft_id,start_time,end_time,flight_duration,dual_time,solo_time,flight_type_id,flight_billing_choice,
    aircraft_levy_amount,external_instructor_name)
    values(b.id,student,archer,b.start_time,b.end_time,1,1,0,payg,'payg_no_credit',15,'Forged name') returning * into l;
  assert l.external_instructor_name='Alex Smith' and l.training_record_status='dismissed' and l.calculated_cost=360 and l.dual_time=1;
  begin
    update flight_logs set external_instructor_name='Someone Else' where id=l.id;
    raise exception 'Saved instructor name was changed';
  exception when others then assert sqlerrm like 'An external flight log keeps%',sqlerrm; end;

  insert into bookings(student_id,aircraft_id,start_time,end_time,status,booking_kind,external_instructor_name)
    values(student,archer,now()-interval '25 hours',now()-interval '24 hours','confirmed','flight','Alex Smith') returning id into shared_check;
  insert into flight_logs(booking_id,created_by,student_id,aircraft_id,start_time,end_time,flight_duration,dual_time,solo_time,flight_type_id,aircraft_levy_amount,shared_charge_request)
    values(shared_check,staff,student,archer,now()-interval '25 hours',now()-interval '24 hours',1,1,0,payg,15,
      jsonb_build_object('payerId',payer,'amountCents',18000,'totalCents',36000)) returning * into l;
  assert l.has_shared_charge and l.total_cost=360 and l.training_record_status='dismissed';

  insert into bookings(student_id,aircraft_id,start_time,end_time,status,booking_kind,external_instructor_name,
    recurrence_series_id,recurrence_occurrence_index,recurrence_occurrence_count)
    values(student,archer,now()+interval '7 days',now()+interval '169 hours','confirmed','flight','Alex Smith',series_id,1,2)
    returning * into series_anchor;
  insert into bookings(student_id,aircraft_id,start_time,end_time,status,booking_kind,external_instructor_name,
    recurrence_series_id,recurrence_occurrence_index,recurrence_occurrence_count)
    values(student,archer,now()+interval '14 days',now()+interval '337 hours','confirmed','flight','Alex Smith',series_id,2,2);
  perform public.update_recurring_booking_series_with_medicals(series_anchor.id,series_anchor.start_time,series_anchor.end_time,
    student,null,archer,'',null,'flight',payg,false,null,null,null,null,null,'standard','Bendigo',null,
    p_external_instructor_name=>'Jamie Jones');
  assert (select count(*)=2 from bookings where recurrence_series_id=series_id and external_instructor_name='Jamie Jones');
end $$;

\ir ../../supabase/migrations/20261217084456_infer_visitor_dual_from_instructor.sql

do $$
declare
  visitor uuid:='00000000-0000-0000-0000-000000000003';
  instructor uuid:='00000000-0000-0000-0000-000000000004';
  vh uuid:='10000000-0000-0000-0000-000000000002';
  starts timestamptz:='2027-01-02 07:30+11';
  ends timestamptz:='2027-01-02 10:00+11';
  b bookings;
begin
  update aircraft
  set required_licence_types=array['CASA Commercial Pilot Licence (CPL)'], max_weight=1157
  where id=vh;
  insert into licences(student_id,type) values(instructor,'CASA Commercial Pilot Licence (CPL)');
  insert into member_medicals(user_id,type_id,medical_type,status,expires_on,validity_mode)
  values(instructor,'casa-class-2','CASA Class 2','active','2028-01-01','expiry_date');

  insert into bookings(student_id,instructor_id,aircraft_id,start_time,end_time,status,booking_kind,is_guest_booking,booking_purpose)
    values(visitor,instructor,vh,starts,ends,'confirmed','flight',true,'casual_flight') returning * into b;
  assert b.medical_operation='casa_dual_class2', 'Selecting the instructor alone marks a visitor booking dual';
  assert b.medical_eligibility_snapshot->'instructor'->>'eligible'='true', 'A valid Class 2 clears the instructor medical check';
  assert b.medical_eligibility_snapshot->'pilot'->>'eligible'='true', 'A visitor under instruction does not need a separate medical';
  b.booking_purpose:='standard';
  assert private.casa_class2_booking_operation(b)='casa_dual_class2', 'The default purpose also works before visitor normalisation';
  b.booking_purpose:='visitor_instruction';
  assert private.casa_class2_booking_operation(b)='casa_dual_class2', 'The explicit purpose still works for previously saved bookings';
  b.booking_purpose:='trial_flight';
  assert private.casa_class2_booking_operation(b) is null, 'Trial flights still use their own medical rules';
  b.booking_purpose:='casual_flight';
  b.trial_flight_voucher_id:=gen_random_uuid();
  assert private.casa_class2_booking_operation(b) is null, 'Voucher flights still use their own medical rules';
  b.trial_flight_voucher_id:=null;
  assert private.booking_licence_medical_results(b,'2027-06-01 07:30+10','2027-06-01 10:00+10')->'instructor'->>'eligible'='false', 'The exemption end date still applies';
  update aircraft set max_weight=8618 where id=vh;
  assert private.casa_class2_booking_operation(b) is null, 'The aircraft weight limit still applies';
  update aircraft set max_weight=1157 where id=vh;
  b.instructor_id:=null;
  assert private.casa_class2_booking_operation(b) is null, 'A solo visitor booking does not get the dual exemption';
end $$;
-- Private aircraft are an instructor reservation, with aircraft identity optional until the log.
alter table aircraft add column private_booking_enabled boolean not null default false;
\ir ../../supabase/migrations/20261016090000_optional_private_aircraft_booking_details.sql
create trigger aa_validate_private_aircraft_booking before insert or update on public.bookings
for each row execute function public.validate_private_aircraft_booking();
\ir ../../supabase/migrations/20261218033850_private_aircraft_booking_medical_exemption.sql

do $$
declare
  private_aircraft uuid:='00000000-0000-4000-8000-000000000001';
  fleet_aircraft uuid:='10000000-0000-0000-0000-000000000002';
  pilot uuid:=gen_random_uuid();
  instructor uuid:=gen_random_uuid();
  course uuid:=gen_random_uuid();
  starts timestamptz:=now()+interval '30 days';
  ends timestamptz:=starts+interval '1 hour';
  registration text;
  booking bookings;
  results jsonb;
begin
  update aircraft set private_booking_enabled=true where id=private_aircraft;
  insert into users(id,role,name) values(pilot,'student','Private pilot fixture'),(instructor,'instructor','Private instructor fixture');
  insert into training_courses(id,medical_requirement_mode,completion_licence_type)
    values(course,'required','CASA Private Pilot Licence (PPL)');
  insert into student_course_enrolments values(pilot,course,'active');

  foreach registration in array array[null,'HLM','VH-HLM','24-4321']::text[] loop
    insert into bookings(student_id,instructor_id,aircraft_id,start_time,end_time,status,booking_kind,private_aircraft_registration)
      values(pilot,instructor,private_aircraft,starts,ends,'confirmed','flight',registration)
      returning * into booking;
    results:=booking.medical_eligibility_snapshot;
    assert results->'pilot'->>'status'='not_required', 'Private aircraft do not gate the pilot on a licence or course medical';
    assert results->'instructor'->>'status'='not_required', 'Private aircraft do not gate the instructor on a licence or medical';
    assert booking.medical_operation is null, 'Private bookings do not use a fleet Class 2 operation';
    assert public.check_booking_medicals(booking.id,true)->>'status'='not_required', 'Preflight follows the same booking policy';
  end loop;

  update bookings set private_aircraft_registration='HLM',end_time=ends+interval '15 minutes'
    where id=booking.id returning * into booking;
  assert booking.private_aircraft_registration='HLM' and booking.medical_eligibility_snapshot->>'status'='not_required',
    'Editing aircraft details or times preserves the exemption';
  perform set_config('request.jwt.claims',jsonb_build_object('sub',pilot,'role','authenticated','aal','aal2')::text,true);
  assert public.check_aircraft_series_medicals(private_aircraft,pilot,instructor,array[starts,starts+interval '7 days'],3600,'HLM'),
    'Members can preflight a private-aircraft series without a licence or medical';
  assert not public.check_aircraft_series_medicals(fleet_aircraft,pilot,instructor,array[starts,starts+interval '7 days'],3600,'HLM'),
    'Private registration text cannot exempt a fleet aircraft';

  begin
    update bookings set aircraft_id=fleet_aircraft where id=booking.id;
    raise exception 'Changing a private booking to fleet allowed an unqualified booking';
  exception when others then
    assert sqlerrm like 'Pilot licence/medical:%' or sqlerrm like 'Instructor licence/medical:%',sqlerrm;
  end;
  begin
    insert into bookings(student_id,aircraft_id,start_time,end_time,status,booking_kind)
      values(pilot,private_aircraft,starts,ends,'confirmed','flight');
    raise exception 'An instructor-free private booking was accepted';
  exception when others then
    assert sqlerrm='Private aircraft instruction requires an instructor.',sqlerrm;
  end;
end $$;
rollback;
