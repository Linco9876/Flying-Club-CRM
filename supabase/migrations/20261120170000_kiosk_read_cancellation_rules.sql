-- Booking rules are already readable by full portal members. Kiosk sessions
-- need the same read access, while staff writes continue to require MFA.
drop policy if exists require_staff_aal2 on public.booking_rules_settings;
create policy require_staff_aal2_insert on public.booking_rules_settings
as restrictive for insert to authenticated
with check (public.staff_session_has_required_assurance());
create policy require_staff_aal2_update on public.booking_rules_settings
as restrictive for update to authenticated
using (public.staff_session_has_required_assurance())
with check (public.staff_session_has_required_assurance());
create policy require_staff_aal2_delete on public.booking_rules_settings
as restrictive for delete to authenticated
using (public.staff_session_has_required_assurance());
