\set ON_ERROR_STOP on
begin;
create schema private;
create function private.assert_function_permission_manifest() returns void language sql as $$select$$;
create table public.flight_review_records(id uuid primary key default gen_random_uuid(),review_type text,status text default 'draft',template_snapshot jsonb default '{}',completion_date date default current_date,reviewer_sign_name text default 'Examiner',reviewer_sign_at timestamptz default now(),reviewer_summary text,ground_minutes int default 45,flight_minutes int default 60,minimums_override_reason text,logbook_entry_confirmed boolean default true,authority_submission_confirmed boolean default true,assessment_details jsonb,next_review_due date);
create table public.flight_review_record_items(review_record_id uuid,required boolean,result text);
create table public.flight_review_attachments(review_record_id uuid,category text);
\ir ../../supabase/migrations/20261006040000_xc_test_training_hours_only.sql
create trigger validate_completion before update on public.flight_review_records for each row execute function public.validate_flight_review_completion();
do $$
declare xc uuid; rpc uuid; field text;
 details jsonb:='{"applicantMembershipNumber":"TEST","applicantMembershipExpiry":"2027-01-01","endorsementsSought":["Cross Country"],"navigationDualHours":5,"navigationSoloHours":2}';
 lifetime jsonb:='{"totalFlightHours":30,"dualFlightHours":25,"commandFlightHours":5,"raausFlightHours":30}';
begin
 insert into flight_review_records(review_type,assessment_details) values('raaus_cross_country_flight_test',details) returning id into xc;
 update flight_review_records set status='completed' where id=xc;
 if (select status from flight_review_records where id=xc)<>'completed' then raise exception 'XC still requires lifetime hours'; end if;
 insert into flight_review_records(review_type,assessment_details) values('raaus_rpc_flight_test',details) returning id into rpc;
 foreach field in array array['totalFlightHours','dualFlightHours','commandFlightHours','raausFlightHours'] loop
  update flight_review_records set assessment_details=details||(lifetime-field) where id=rpc;
  begin
   update flight_review_records set status='completed' where id=rpc;
   raise exception 'Initial RPC accepted missing %',field;
  exception when others then
   if sqlerrm not like 'Complete the RAAus applicant and aeronautical experience%' then raise; end if;
  end;
 end loop;
 update flight_review_records set assessment_details=details||lifetime,status='completed' where id=rpc;
 insert into flight_review_records(review_type,assessment_details) values('raaus_cross_country_flight_test',details-'applicantMembershipNumber') returning id into xc;
 begin
  update flight_review_records set status='completed' where id=xc;
  raise exception 'XC membership guard removed';
 exception when others then if sqlerrm not like 'Complete the RAAus applicant membership%' then raise; end if; end;
 update flight_review_records set assessment_details=details where id=xc;
 insert into flight_review_record_items values(xc,true,'not_assessed');
 begin
  update flight_review_records set status='completed' where id=xc;
  raise exception 'XC checklist guard removed';
 exception when others then if sqlerrm not like '%required review items%' then raise; end if; end;
end $$;
rollback;
\echo XC completion without lifetime hours and unchanged RPC requirements passed.
