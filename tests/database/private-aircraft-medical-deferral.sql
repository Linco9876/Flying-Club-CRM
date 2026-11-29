\set ON_ERROR_STOP on
begin;
alter table public.bookings add column medical_operation text, add column medical_eligibility_snapshot jsonb;
create function private.booking_licence_medical_results(public.bookings,timestamptz,timestamptz) returns jsonb language sql as $$ select current_setting('test.medical_results')::jsonb $$;
\ir ../../supabase/migrations/20261016093000_defer_private_booking_licence_classification.sql
create trigger test_medical_assessment before insert or update on public.bookings for each row execute function private.assess_booking_medicals();
do $$
declare bid uuid; snapshot jsonb; rejected boolean; unknown jsonb;
begin
 update public.aircraft set private_booking_enabled=true where id='00000000-0000-4000-8000-000000000001';
 unknown:=jsonb_build_object('pilot',jsonb_build_object('eligible',true),'instructor',jsonb_build_object('eligible',false,'reason','Private aircraft registration needs staff review to identify its required licences.'));
 perform set_config('test.medical_results',unknown::text,true);
 insert into public.bookings(aircraft_id,instructor_id,start_time,end_time)
 values('00000000-0000-4000-8000-000000000001',gen_random_uuid(),'2030-01-01 10:00+11','2030-01-01 11:00+11') returning id,medical_eligibility_snapshot into bid,snapshot;
 assert snapshot->'instructor'->>'status'='pending_aircraft_details', 'Blank registration must be pending';
 assert snapshot->'instructor'->>'eligible' is null, 'Pending is not eligible';
 rejected:=false;
 begin update public.bookings set private_aircraft_registration='UNKNOWN' where id=bid;
 exception when others then rejected:=sqlerrm like 'Instructor licence/medical:%'; end;
 assert rejected, 'Supplied unknown registration must still be rejected';
 perform set_config('test.medical_results','{"pilot":{"eligible":true},"instructor":{"eligible":false,"reason":"Medical restriction requires staff review."}}',true);
 rejected:=false;
 begin update public.bookings set start_time=start_time+interval '1 minute' where id=bid;
 exception when others then rejected:=sqlerrm like '%Medical restriction%'; end;
 assert rejected, 'Blank registration bypassed instructor restriction';
 perform set_config('test.medical_results','{"pilot":{"eligible":false,"reason":"Course medical expired"},"instructor":{"eligible":true}}',true);
 rejected:=false;
 begin update public.bookings set start_time=start_time+interval '1 minute' where id=bid;
 exception when others then rejected:=sqlerrm like '%Course medical expired%'; end;
 assert rejected, 'Blank registration bypassed course medical requirement';
 perform set_config('test.medical_results','{"pilot":{"eligible":true},"instructor":{"eligible":true}}',true);
 update public.bookings set private_aircraft_registration='24-1234' where id=bid returning medical_eligibility_snapshot into snapshot;
 assert snapshot->'instructor'->>'eligible'='true', 'Details did not trigger reassessment';
 assert snapshot->'instructor'->>'status' is null, 'Pending status retained after reassessment';
end $$;
rollback;
\echo Private aircraft booking medical deferral assertions passed.
