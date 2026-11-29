-- Notify an unchanged supervisor when someone else changes the supervised booking.
-- Reassignment notifications remain owned by record_booking_duty_and_supervision.
create or replace function private.notify_supervisor_booking_change()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare changes text[]:='{}'; instructor_name text; actor_name text; old_aircraft text; new_aircraft text; zone text:='Australia/Sydney';
begin
 if old.supervising_instructor_id is null
   or old.supervising_instructor_id is distinct from new.supervising_instructor_id
   or old.supervising_instructor_id=auth.uid() then return new; end if;
 select coalesce(nullif(timezone,''),'Australia/Sydney') into zone from public.organisation_settings order by updated_at desc nulls last limit 1;
 zone:=coalesce(zone,'Australia/Sydney');
 if old.start_time is distinct from new.start_time or old.end_time is distinct from new.end_time then
  changes:=array_append(changes,format('Time: %s–%s → %s–%s (%s)',to_char(old.start_time at time zone zone,'Dy DD Mon YYYY HH24:MI'),to_char(old.end_time at time zone zone,'DD Mon HH24:MI'),to_char(new.start_time at time zone zone,'Dy DD Mon YYYY HH24:MI'),to_char(new.end_time at time zone zone,'DD Mon HH24:MI'),zone));
 end if;
 if old.aircraft_id is distinct from new.aircraft_id or old.private_aircraft_registration is distinct from new.private_aircraft_registration or old.private_aircraft_type is distinct from new.private_aircraft_type then
  select registration into old_aircraft from public.aircraft where id=old.aircraft_id;
  select registration into new_aircraft from public.aircraft where id=new.aircraft_id;
  changes:=array_append(changes,format('Aircraft: %s → %s',coalesce(old_aircraft,nullif(old.private_aircraft_registration,''),'No aircraft'),coalesce(new_aircraft,nullif(new.private_aircraft_registration,''),'No aircraft')));
 end if;
 if old.instructor_id is distinct from new.instructor_id then
  changes:=array_append(changes,format('Instructor: %s → %s',coalesce((select name from users where id=old.instructor_id),'None'),coalesce((select name from users where id=new.instructor_id),'None')));
 end if;
 if old.student_id is distinct from new.student_id or old.guest_name is distinct from new.guest_name then changes:=array_append(changes,'Pilot / student changed.'); end if;
 if old.location_id is distinct from new.location_id or old.location is distinct from new.location then changes:=array_append(changes,format('Location: %s → %s',coalesce(old.location,'Not specified'),coalesce(new.location,'Not specified'))); end if;
 if old.booking_kind is distinct from new.booking_kind then changes:=array_append(changes,format('Session: %s → %s',coalesce(old.booking_kind,'flight'),coalesce(new.booking_kind,'flight'))); end if;
 if old.has_conflict is distinct from new.has_conflict then changes:=array_append(changes,case when new.has_conflict then 'Booking now has a resource conflict.' else 'Resource conflict cleared.' end); end if;
 if (old.deleted_at is null and new.deleted_at is not null) or (old.status is distinct from new.status and new.status in ('cancelled','no-show')) then
  changes:=array_append(changes,'Booking cancelled or marked as a no-show; supervision is no longer needed.');
 elsif (old.deleted_at is not null and new.deleted_at is null) or (old.status in ('cancelled','no-show') and new.status not in ('cancelled','no-show')) then
  changes:=array_append(changes,'Booking reinstated; check the supervision arrangement.');
 end if;
 if cardinality(changes)=0 then return new; end if;
 select name into instructor_name from public.users where id=new.instructor_id;
 select name into actor_name from public.users where id=auth.uid();
 insert into public.notifications(user_id,type,title,message,booking_id,metadata,is_read)
 values(new.supervising_instructor_id,'supervision_changed','Supervised booking changed',
 format('%s changed the booking you supervise for %s on %s. %s',coalesce(actor_name,'The system'),coalesce(instructor_name,'the instructor'),to_char(new.start_time at time zone zone,'Dy DD Mon YYYY'),array_to_string(changes,' ')),new.id,
 jsonb_build_object('notification_kind','supervised_booking_change','route','/calendar','booking_id',new.id,'actor_id',auth.uid(),'changes',to_jsonb(changes),'old_start',old.start_time,'old_end',old.end_time,'new_start',new.start_time,'new_end',new.end_time),false);
 return new;
end $$;
revoke all on function private.notify_supervisor_booking_change() from public,anon,authenticated,service_role;
create trigger notify_unchanged_supervisor_after_booking_change after update on public.bookings
for each row execute function private.notify_supervisor_booking_change();
