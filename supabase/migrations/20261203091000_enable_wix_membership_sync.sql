insert into private.function_permission_manifest
  (signature,function_name,classification,allowed_roles,security_definer,fixed_search_path,rationale,reviewed_at)
values
 ('public.claim_wix_membership_sync(p_token uuid)','claim_wix_membership_sync','service_worker',array['service_role'],true,true,'Private Wix membership sync lease','2026-12-03'),
 ('public.wix_current_members(p_offset integer)','wix_current_members','service_worker',array['service_role'],true,true,'Private current legal member roster for Wix','2026-12-03'),
 ('public.wix_current_member_count()','wix_current_member_count','service_worker',array['service_role'],true,true,'Verify complete membership snapshot','2026-12-03'),
 ('public.invoke_wix_membership_sync()','invoke_wix_membership_sync','service_worker',array['service_role'],true,true,'Private scheduler invokes authenticated Wix worker','2026-12-03')
on conflict(signature) do update set classification=excluded.classification,
  allowed_roles=excluded.allowed_roles,security_definer=excluded.security_definer,
  fixed_search_path=excluded.fixed_search_path,rationale=excluded.rationale,reviewed_at=excluded.reviewed_at;

select private.assert_function_permission_manifest();
select cron.schedule('bfc-wix-membership-sync','*/5 * * * *','select public.invoke_wix_membership_sync();');
