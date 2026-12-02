-- Calendar readers receive invalidation signals and continue to load rows
-- through the existing role-scoped booking, roster and fleet queries.
create policy "Full portal users receive calendar invalidations"
on realtime.messages for select to authenticated
using (
  topic = 'portal-calendar'
  and extension = 'broadcast'
  and (select realtime.topic()) = 'portal-calendar'
  and (select public.current_user_has_full_portal_access())
);

create function private.broadcast_calendar_invalidation()
returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  perform realtime.send(jsonb_build_object('domain', tg_argv[0]), 'invalidate', 'portal-calendar', true);
  return null;
end;
$$;
revoke all on function private.broadcast_calendar_invalidation() from public, anon, authenticated, service_role;

create trigger broadcast_calendar_bookings
after insert or update or delete on public.bookings
for each statement execute function private.broadcast_calendar_invalidation('bookings');
create trigger broadcast_calendar_flight_logs
after insert or update or delete on public.flight_logs
for each statement execute function private.broadcast_calendar_invalidation('bookings');
create trigger broadcast_calendar_ground_logs
after insert or update or delete on public.ground_session_logs
for each statement execute function private.broadcast_calendar_invalidation('bookings');

create trigger broadcast_calendar_instructor_absences
after insert or update or delete on public.instructor_absences
for each statement execute function private.broadcast_calendar_invalidation('availability');
create trigger broadcast_calendar_instructor_weekly_schedules
after insert or update or delete on public.instructor_weekly_schedules
for each statement execute function private.broadcast_calendar_invalidation('availability');
create trigger broadcast_calendar_instructor_schedule_changes
after insert or update or delete on public.instructor_schedule_changes
for each statement execute function private.broadcast_calendar_invalidation('availability');

create trigger broadcast_calendar_aircraft_downtime
after insert or update or delete on public.aircraft_downtime
for each statement execute function private.broadcast_calendar_invalidation('downtime');
create trigger broadcast_calendar_aircraft
after insert or update or delete on public.aircraft
for each statement execute function private.broadcast_calendar_invalidation('fleet');
create trigger broadcast_calendar_settings
after insert or update or delete on public.calendar_settings
for each statement execute function private.broadcast_calendar_invalidation('settings');
