-- Retry and its audit record commit together; only the authenticated Edge handler may call this.
create function public.retry_accounting_held_membership(p_application_id uuid,p_actor_id uuid,p_review_version_id uuid) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare member_id uuid;
begin
 if not exists(select 1 from public.users where id=p_actor_id and is_active) then raise exception 'Active administrator required'; end if;
 if not exists(select 1 from public.xero_mapping_versions v join public.xero_connection_settings c on c.tenant_id=v.tenant_id where c.id and v.id=p_review_version_id and v.status='approved' and v.effective_from<=now()) then raise exception 'An approved effective accounting review is required'; end if;
 update public.membership_application_billing set status='queued',attempts=0,error=null,next_attempt_at=now(),updated_at=now()
 where application_id=p_application_id and status='needs_review' and invoice_id is null and error like 'Accounting review required:%'
 returning user_id into member_id;
 if not found then return false; end if;
 insert into public.membership_status_events(application_id,user_id,event_type,actor_id,details)
 values(p_application_id,member_id,'application_accounting_review_retry',p_actor_id,jsonb_build_object('reviewVersionId',p_review_version_id,'reason','Administrator confirmed retry after accounting settings review'));
 return true;
end $$;
revoke all on function public.retry_accounting_held_membership(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.retry_accounting_held_membership(uuid,uuid,uuid) to service_role;
insert into private.function_permission_manifest(signature,function_name,classification,allowed_roles,security_definer,fixed_search_path,rationale,reviewed_at)
values('public.retry_accounting_held_membership(p_application_id uuid, p_actor_id uuid, p_review_version_id uuid)','retry_accounting_held_membership','service_worker',array['service_role'],true,true,'MFA-admin Edge handler verifies actual settings before atomic retry and audit; no direct client access.',current_date);
