-- Instructors may read operational booking/log history, not other admin audits.
create policy "Instructors read booking and flight log history"
on public.admin_audit_log for select to authenticated
using (
  table_name in ('bookings', 'flight_logs')
  and coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
  and exists (
    select 1 from public.user_roles
    where user_id = auth.uid() and role = 'instructor'
  )
);

create policy "Instructors read booking and flight log operations"
on public.operations_audit_events for select to authenticated
using (
  entity_type in ('booking', 'flight_log')
  and coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
  and exists (
    select 1 from public.user_roles
    where user_id = auth.uid() and role = 'instructor'
  )
);
