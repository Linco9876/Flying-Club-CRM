create or replace function private.assess_booking_medicals() returns trigger
language plpgsql security definer set search_path=public,private as $$
declare participant text;
begin
 new.medical_operation:=null;
 if tg_op='UPDATE' and (new.student_id,new.instructor_id,new.aircraft_id,new.start_time,new.end_time,new.private_aircraft_registration,new.status,new.booking_kind,new.is_guest_booking,new.deleted_at) is not distinct from (old.student_id,old.instructor_id,old.aircraft_id,old.start_time,old.end_time,old.private_aircraft_registration,old.status,old.booking_kind,old.is_guest_booking,old.deleted_at) then
   new.medical_eligibility_snapshot:=old.medical_eligibility_snapshot;return new;
 end if;
 if new.status in ('cancelled','no-show') or new.deleted_at is not null then return new;end if;
 new.medical_eligibility_snapshot:=private.booking_licence_medical_results(new,new.start_time,new.end_time);
 -- Only booking-time classification is deferred. Never turn an unknown aircraft
 -- into a successful licence check, or defer a real medical restriction.
 if new.aircraft_id='00000000-0000-4000-8000-000000000001'::uuid
   and nullif(btrim(new.private_aircraft_registration),'') is null then
   foreach participant in array array['pilot','instructor'] loop
     if new.medical_eligibility_snapshot->participant->>'reason' = 'Private aircraft registration needs staff review to identify its required licences.' then
       new.medical_eligibility_snapshot:=jsonb_set(new.medical_eligibility_snapshot,array[participant],
         jsonb_build_object('eligible',null,'status','pending_aircraft_details',
           'reason','Aircraft-specific licence and medical checks are pending private aircraft registration.'));
     end if;
   end loop;
 end if;
 if new.start_time>=now() then
   if new.medical_eligibility_snapshot->'pilot'->>'eligible'='false' then raise exception 'Pilot licence/medical: %',new.medical_eligibility_snapshot->'pilot'->>'reason';end if;
   if new.medical_eligibility_snapshot->'instructor'->>'eligible'='false' then raise exception 'Instructor licence/medical: %',new.medical_eligibility_snapshot->'instructor'->>'reason';end if;
 end if;
 return new;
end $$;
revoke all on function private.assess_booking_medicals() from public,anon,authenticated;

