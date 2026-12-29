-- Run in an empty PostgreSQL 17 database with Supabase's three API roles.
-- All people, amounts and Xero references are fictional. No network required.
begin;
create schema auth;
create schema private;
create function auth.uid() returns uuid language sql as $$ select current_setting('test.actor')::uuid $$;
create function auth.role() returns text language sql as $$ select 'authenticated'::text $$;
create function auth.jwt() returns jsonb language sql as $$ select jsonb_build_object('aal',current_setting('test.aal')) $$;
create function public.current_user_is_admin() returns boolean language sql as $$ select current_setting('test.admin')::boolean $$;
create table private.function_permission_manifest(signature text,function_name text,classification text,allowed_roles text[],
  security_definer boolean,fixed_search_path boolean,rationale text,reviewed_at date);
create function private.assert_function_permission_manifest() returns void language plpgsql as $$ begin end $$;
create table public.account_transactions (id uuid, user_id uuid, amount numeric, created_by uuid, verified_status text, stripe_checkout_session_id text);
create table public.bookings (id uuid, student_id uuid, status text, guest_name text, casual_contact_id uuid);
create table public.casual_contact_events (id uuid, casual_contact_id uuid, event_type text, booking_id uuid, target_user_id uuid, actor_id uuid, details jsonb, created_at timestamptz);
create table public.casual_contacts (id uuid, name text, email text, phone text, status text, promoted_to_user_id uuid, promoted_at timestamptz, xero_contact_id text, xero_contact_name text, xero_contact_email text, xero_contact_linked_at timestamptz, created_by uuid, created_at timestamptz, updated_at timestamptz, last_booking_at timestamptz, metadata jsonb, primary key(id));
create table public.club_memberships (id uuid, user_id uuid);
create table public.endorsements (id uuid, student_id uuid, type text, is_active boolean);
create table public.external_logbook_entries (id uuid, user_id uuid);
create table public.flight_charge_shares (xero_invoice_id text,id uuid, flight_log_id uuid, payer_id uuid, operation_token uuid);
create table public.flight_logs (id uuid, booking_id uuid, total_cost numeric(10,2), student_id uuid, xero_invoice_id text, has_shared_charge boolean);
create table public.flight_review_attachments (id uuid, candidate_id uuid);
create table public.flight_review_records (id uuid, candidate_id uuid, flight_log_id uuid, status text);
create table public.goboko_booking_imports (goboko_booking_id bigint, student_id uuid);
create table public.ground_session_logs (id uuid, booking_id uuid, student_id uuid, xero_invoice_id text);
create table public.invoices (id uuid, student_id uuid, status text);
create table public.learning_program_enrolments (id uuid, program_id uuid, user_id uuid, status text);
create table public.learning_step_progress (id uuid, program_id uuid, step_id uuid, user_id uuid, status text);
create table public.licences (id uuid, student_id uuid, type text, is_active boolean);
create table public.logbook_baselines (user_id uuid);
create table public.logbook_entry_notes (id uuid, flight_log_id uuid, user_id uuid);
create table public.manual_flight_invoice_reviews (flight_log_id uuid, operation_token uuid);
create table public.member_medicals (id uuid, user_id uuid, status text);
create table public.member_stripe_payment_methods (user_id uuid, active boolean);
create table public.membership_application_billing (application_id uuid, user_id uuid, status text);
create table public.membership_applications (id uuid, user_id uuid, status text);
create table public.membership_change_requests (id uuid, user_id uuid, status text);
create table public.membership_payment_preferences (user_id uuid, auto_renew boolean, stripe_payment_method_id text);
create table public.membership_provider_payments (id uuid, user_id uuid, status text);
create table public.membership_status_events (id uuid, user_id uuid);
create table public.payment_reconciliation_cases (id uuid, flight_log_id uuid, user_id uuid, status text);
create table public.renewal_exits (id uuid, member_id uuid, status text);
create table public.renewal_guardians (guardian_id uuid);
create table public.renewal_orders (id uuid, member_id uuid, state text);
create table public.student_course_enrolments (id uuid, student_id uuid, course_id uuid, status text);
create table public.student_documents (id uuid, student_id uuid, storage_path text, staff_only boolean);
create table public.student_exam_results (id uuid, student_id uuid, course_id uuid);
create table public.student_matrix_assessments (id uuid, student_id uuid, course_id uuid);
create table public.student_record_import_batches (id uuid, student_id uuid, status text, course_id uuid);
create table public.student_syllabi (id uuid, student_id uuid, syllabus_id uuid);
create table public.students (id uuid, raaus_id text, casa_id text, medical_type text, medical_expiry date, licence_expiry date, date_of_birth date, prepaid_balance numeric(10,2), emergency_contact_name text, emergency_contact_phone text, emergency_contact_relationship text, created_at timestamptz, updated_at timestamptz, occupation text, alternate_phone text, last_flight_review date, last_raaus_bfr_date date, last_casa_afr_date date, primary key(id));
create table public.training_deficiencies (id uuid, student_id uuid, course_id uuid, status text);
create table public.training_records (id uuid, student_id uuid, status text, course_id uuid, flight_log_id uuid);
create table public.trial_flight_vouchers (id uuid, status text, redeemed_by_user_id uuid, payer_user_id uuid);
create table public.user_roles (user_id uuid, role text);
create table public.users (created_at timestamptz, id uuid, email text, name text, role text, phone text, updated_at timestamptz, is_senior_instructor boolean, date_of_birth date, mobile_phone text, home_phone text, work_phone text, address text, emergency_contact_name text, emergency_contact_phone text, emergency_contact_relationship text, is_active boolean, portal_access_scope text, xero_contact_id text, xero_contact_name text, xero_contact_email text, xero_contact_linked_at timestamptz, xero_contact_sync_status text, xero_contact_sync_error text, xero_contact_last_synced_at timestamptz, xero_tenant_id text, xero_origin_verified boolean, primary key(id));
create table public.wix_member_contacts (user_id uuid);
create table public.xero_balance_snapshots (tenant_id text, contact_id text, checked_at timestamptz, overpayment_cents bigint, prepayment_cents bigint, credit_note_cents bigint, outstanding_cents bigint);
create table public.xero_connection_settings (id boolean, tenant_id text, disconnected_at timestamptz, expected_tenant_id text, posting_enabled boolean);
create table public.xero_contact_link_history (id uuid, user_id uuid, tenant_id text, contact_id text, previous_contact_id text, contact_name text, contact_email text, actor_id uuid, created_at timestamptz);
create table public.xero_invoice_portal_payments (id uuid, user_id uuid, status text);
create table public.xero_sync_queue (entity_id uuid, status text);
create unique index users_xero_unique on public.users(xero_contact_id);
create table effects(note text);
create function public.queue_participant_booking_confirmation() returns trigger language plpgsql security definer as $$
begin insert into effects values ('booking');return new; end $$;
create function private.queue_xero_flight_invoice_sync() returns trigger language plpgsql security definer as $$
begin insert into effects values ('xero');return new; end $$;
create trigger ordinary_booking after insert or update of student_id on public.bookings
  for each row execute function public.queue_participant_booking_confirmation();
create trigger ordinary_flight before insert or update on public.flight_logs
  for each row when (not new.has_shared_charge) execute function private.queue_xero_flight_invoice_sync();

\ir ../../supabase/migrations/20261229050000_admin_contact_merge.sql
grant select,insert,update,delete on public.users,public.bookings to authenticated;
set local role authenticated;
insert into public.users(id,name) values(gen_random_uuid(),'original');
update public.users set name='still works';
insert into public.bookings(id) values(gen_random_uuid());
update public.bookings set student_id=gen_random_uuid();
reset role;

do $$ begin
  assert (select count(*)=2 from effects), 'ordinary triggers have changed';
  assert not has_function_privilege('anon','public.admin_contact_merge(jsonb)','EXECUTE');
  assert not has_table_privilege('authenticated','private.contact_merges','SELECT');
end $$;
truncate public.users,public.bookings,effects;
set local test.actor='00000000-0000-0000-0000-000000000001';
set local test.admin='true';
set local test.aal='aal2';
insert into public.users(id,name,email,portal_access_scope,role,is_active) values
('00000000-0000-0000-0000-000000000001','Admin','admin@example.invalid','full','admin',true),
('00000000-0000-0000-0000-000000000002','Pilot','keep@example.invalid','full','pilot',true),
('00000000-0000-0000-0000-000000000003','Pat Pilot','other@example.invalid','full','student',true);
insert into public.xero_connection_settings(id,tenant_id,expected_tenant_id) values (true,'club','club');
insert into public.xero_balance_snapshots(tenant_id,contact_id,checked_at,overpayment_cents,prepayment_cents,credit_note_cents,outstanding_cents)
  values ('club','x1',now(),4000,1500,200,1000);
do $test$
declare
  a uuid:='00000000-0000-0000-0000-000000000002';
  b uuid:='00000000-0000-0000-0000-000000000003';
  c uuid:=gen_random_uuid();
  d uuid:=gen_random_uuid();
  flight uuid:=gen_random_uuid();
  booking uuid:=gen_random_uuid();
  req jsonb:=jsonb_build_object('action','preview','kind','user','keepId',a,'otherId',b,'choices','{"name":"other"}'::jsonb);
  response jsonb;
  confirm jsonb;
begin
  insert into public.students(id,prepaid_balance) values(a,100.12),(b,39.89);
  update public.users set mobile_phone='0400000000',xero_contact_id='x1',xero_tenant_id='club',xero_origin_verified=true where id=b;
  insert into public.bookings(id,student_id,status) values(booking,b,'cancelled');
  insert into public.flight_logs(id,booking_id,student_id,xero_invoice_id,total_cost,has_shared_charge) values(flight,booking,b,'invoice1',400,false);
  insert into public.ground_session_logs(id,student_id,xero_invoice_id) values(gen_random_uuid(),b,'invoice2');
  insert into public.account_transactions(id,user_id,amount,created_by) values(gen_random_uuid(),b,39.89,b);
  insert into public.student_documents(id,student_id,staff_only,storage_path) values(gen_random_uuid(),b,true,'unchanged');
  insert into public.goboko_booking_imports(goboko_booking_id,student_id) values(99,b);
  truncate effects;
  insert into public.trial_flight_vouchers(id,payer_user_id,redeemed_by_user_id) values(gen_random_uuid(),b,b);
  insert into public.user_roles(user_id,role) values(b,'instructor');
  assert public.admin_contact_merge(req)->>'previewId' is null, 'staff duplicate allowed';
  delete from public.user_roles where user_id=b;
  insert into public.flight_charge_shares(id,flight_log_id,payer_id) values(gen_random_uuid(),flight,a),(gen_random_uuid(),flight,b);
  assert public.admin_contact_merge(req)->>'previewId' is null, 'combined two portions of a shared charge';
  delete from public.flight_charge_shares;
  begin
    perform public.admin_contact_merge(req||jsonb_build_object('otherId',a));
    assert false,'same profile admitted';
  exception when raise_exception then assert sqlerrm like 'Select two%'; end;
  begin
    perform public.admin_contact_merge(req||'{"kind":"visitor"}');
    assert false,'mismatched types admitted';
  exception when raise_exception then assert sqlerrm like 'One profile%'; end;
  insert into public.club_memberships(id,user_id) values(gen_random_uuid(),a),(gen_random_uuid(),b);
  assert public.admin_contact_merge(req)->>'previewId' is null, 'duplicate memberships must be resolved';
  delete from public.club_memberships where user_id=a;
  update public.students set emergency_contact_name='A',emergency_contact_phone='0433000000' where id=a;
  update public.users set emergency_contact_name='B' where id=b;
  perform set_config('test.admin','false',true);
  begin
    perform public.admin_contact_merge(req);
    assert false,'non admin admitted';
  exception when raise_exception then assert sqlerrm like 'Sign in%'; end;
  perform set_config('test.admin','true',true);
  perform set_config('test.aal','aal1',true);
  begin
    perform public.admin_contact_merge(req||'{"action":"search","search":"Pat"}');
    assert false,'weak MFA admitted';
  exception when raise_exception then assert sqlerrm like 'Sign in%'; end;
  perform set_config('test.aal','aal2',true);
  assert jsonb_array_length(public.admin_contact_merge(req||'{"action":"search","search":"Pat"}'))=1;
  begin
    perform public.admin_contact_merge(req||'{"choices":{"role":"other"}}');
    assert false,'role override admitted';
  exception when raise_exception then assert sqlerrm like 'Invalid profile%'; end;

  update public.users set xero_contact_id='x2' where id=a;
  response:=public.admin_contact_merge(req);
  assert response->>'previewId' is null and response->'blockers'->>0 like 'Different Xero%';
  update public.users set xero_contact_id=null where id=a;
  response:=public.admin_contact_merge(req);
  assert response->'portalBalances'->>2='140.01' and response#>>'{xero,snapshot,creditCents}'='5700',response::text;
  assert response#>>'{counts,Bookings}'='1' and (select student_id=b from public.bookings where id=booking);
  confirm:=req||jsonb_build_object('action','confirm','confirmed',true,'previewId',response->>'previewId');
  update public.students set prepaid_balance=-20 where id=b;
  begin
    perform public.admin_contact_merge(confirm);
    assert false,'stale preview accepted';
  exception when raise_exception then assert sqlerrm like 'The preview%'; end;
  assert (select student_id=b from public.flight_logs where id=flight);
  response:=public.admin_contact_merge(req);
  confirm:=confirm||jsonb_build_object('previewId',response->>'previewId');
  begin
    perform public.admin_contact_merge(confirm||'{"choices":{"name":"keep"}}');
    assert false,'changed choice accepted';
  exception when raise_exception then assert sqlerrm like 'The preview%'; end;
  -- Force a late failure after the ownership and money updates have run.
  alter table public.users add constraint simulated_failure check (not is_merged);
  begin
    perform public.admin_contact_merge(confirm);
    assert false,'merge did not abort';
  exception when raise_exception then assert sqlerrm like 'Conflicting%'; end;
  assert (select prepaid_balance=-20 from public.students where id=b);
  assert (select student_id=b from public.flight_logs where id=flight);
  assert (select count(*)=0 from private.contact_merges);
  alter table public.users drop constraint simulated_failure;
  perform public.admin_contact_merge(confirm);
  assert (select payer_user_id=a and redeemed_by_user_id=a from public.trial_flight_vouchers);
  assert not exists(select 1 from effects), 'merge queued a notification or invoice';
  assert (select user_id=a from public.club_memberships);
  assert (select emergency_contact_name='A' and emergency_contact_phone='0433000000' from public.users where id=a);
  assert (select email='keep@example.invalid' and name='Pat Pilot' and xero_contact_id='x1' and mobile_phone='0400000000' from public.users where id=a);
  assert (select is_merged and not is_active and xero_contact_id is null from public.users where id=b);
  assert (select prepaid_balance=80.12 from public.students where id=a) and (select prepaid_balance=0 from public.students where id=b);
  assert (select student_id=a and status='cancelled' from public.bookings where id=booking);
  assert (select student_id=a and xero_invoice_id='invoice1' and total_cost=400 from public.flight_logs where id=flight);
  assert (select student_id=a and xero_invoice_id='invoice2' from public.ground_session_logs);
  assert (select user_id=a and created_by=b and amount=39.89 from public.account_transactions);
  assert (select student_id=a and staff_only and storage_path='unchanged' from public.student_documents);
  assert (select count(*)=1 from private.contact_merges);
  assert response#>>'{counts,Xero invoice links}'='2';
  begin
    insert into public.account_transactions(id,user_id,amount) values(gen_random_uuid(),b,100);
    assert false,'posted to merged account';
  exception when raise_exception then assert sqlerrm like 'This profile has been merged%'; end;
  begin
    perform public.admin_contact_merge(confirm);
    assert false,'replay accepted';
  exception when raise_exception then assert sqlerrm like 'One profile%'; end;
  begin
    update public.users set is_active=true,is_merged=false where id=b;
    assert false,'restored duplicate';
  exception when raise_exception then assert sqlerrm like 'This login%'; end;

  insert into public.casual_contacts(id,name,email,status) values(c,'Visitor','visitor@example.invalid','active'),(d,'Sam Visitor','sam@example.invalid','active');
  insert into public.bookings(id,casual_contact_id,guest_name,student_id) values(gen_random_uuid(),d,'Original snapshot',a);
  req:=jsonb_build_object('action','preview','kind','visitor','keepId',c,'otherId',d,'choices','{"email":"other"}'::jsonb);
  response:=public.admin_contact_merge(req);
  perform public.admin_contact_merge(req||jsonb_build_object('action','confirm','confirmed',true,'previewId',response->>'previewId'));
  assert (select email='sam@example.invalid' and name='Visitor' from public.casual_contacts where id=c);
  assert (select status='merged' and email is null from public.casual_contacts where id=d);
  assert (select casual_contact_id=c and student_id=a from public.bookings where guest_name='Original snapshot');
  assert (select count(*)=2 from private.contact_merges);
  update public.bookings set student_id=a where id=booking;
  assert (select count(*)=2 from effects),'ordinary notifications did not resume';
end $test$;
rollback;
