insert into private.function_permission_manifest(signature,function_name,classification,allowed_roles,security_definer,fixed_search_path,rationale,reviewed_at) values
('public.claim_membership_renewal_worker()','claim_membership_renewal_worker','service_worker',array['service_role'],true,true,'Existing service-only membership renewal worker; grants verified during manifest repair.',date '2026-10-06'),
('public.invoke_membership_renewal_worker()','invoke_membership_renewal_worker','service_worker',array['service_role'],true,true,'Existing service-only membership renewal worker; grants verified during manifest repair.',date '2026-10-06'),
('public.claim_membership_invoice(p_invoice_id uuid, p_token uuid)','claim_membership_invoice','service_worker',array['service_role'],true,true,'Existing service-only membership renewal worker; grants verified during manifest repair.',date '2026-10-06'),
('public.cease_unpaid_renewal(p_period_id uuid)','cease_unpaid_renewal','service_worker',array['service_role'],true,true,'Existing service-only membership renewal worker; grants verified during manifest repair.',date '2026-10-06')
on conflict(signature) do nothing;
select private.assert_function_permission_manifest();
