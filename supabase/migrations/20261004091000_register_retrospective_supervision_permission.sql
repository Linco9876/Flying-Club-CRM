insert into private.function_permission_manifest(signature,function_name,classification,allowed_roles,security_definer,fixed_search_path,rationale,reviewed_at)
values('public.assign_booking_supervisor(p_booking_id uuid, p_supervisor_id uuid, p_duty_override_reason text, p_availability_override_reason text)',
'assign_booking_supervisor','authenticated_self_service',array['authenticated','service_role'],true,true,
'CFI/DCFI-only allocation; past unlogged sessions require an audited actual-supervision reason. Availability consent does not override duty limits.',date '2026-10-04')
on conflict(signature) do update set rationale=excluded.rationale,reviewed_at=excluded.reviewed_at;
notify pgrst,'reload schema';
