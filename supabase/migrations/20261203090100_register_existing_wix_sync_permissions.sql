-- The hosted Wix schema was applied before it was recorded in the repository.
-- Record and verify its existing grants without changing the service worker.
insert into private.function_permission_manifest (
  signature, function_name, classification, allowed_roles, security_definer, fixed_search_path, rationale, reviewed_at
) values
  ('public.claim_wix_membership_sync(p_token uuid)', 'claim_wix_membership_sync', 'service_worker',
    array['service_role']::text[], true, true, 'Claims the verified Wix sync worker lease.', date '2026-12-03'),
  ('public.wix_current_members(p_offset integer)', 'wix_current_members', 'service_worker',
    array['service_role']::text[], true, true, 'Lists current club members for the existing Wix service worker.', date '2026-12-03'),
  ('public.wix_current_member_count()', 'wix_current_member_count', 'service_worker',
    array['service_role']::text[], true, true, 'Counts current club members for the existing Wix service worker.', date '2026-12-03'),
  ('public.invoke_wix_membership_sync()', 'invoke_wix_membership_sync', 'service_worker',
    array['service_role']::text[], true, true, 'Invokes the existing Wix service worker with server-side authentication.', date '2026-12-03')
on conflict (signature) do nothing;

select private.assert_function_permission_manifest();
