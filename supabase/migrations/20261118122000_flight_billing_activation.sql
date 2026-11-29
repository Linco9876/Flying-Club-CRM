create function public.set_flight_billing_enabled(p_enabled boolean) returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if p_enabled is null or not public.current_user_is_admin() or auth.jwt()->>'aal' is distinct from 'aal2' or not exists(select 1 from users where id=auth.uid() and is_active) then raise exception 'Active administrator with MFA required.'; end if;
 if p_enabled and not exists(select 1 from xero_connection_settings c join xero_mapping_versions m on m.tenant_id=c.tenant_id where c.id and c.tenant_id=c.expected_tenant_id and c.disconnected_at is null and m.status='approved' and m.effective_from<=now()) then raise exception 'Verify Xero and approve flight mappings before enabling.'; end if;
 update financial_operation_controls set billing_actions_enabled=false,flight_invoicing_enabled=p_enabled,flight_prepaid_allocation_enabled=p_enabled,flight_billing_enabled_at=case when p_enabled then coalesce(flight_billing_enabled_at,now()) else flight_billing_enabled_at end,updated_by=auth.uid(),updated_at=now() where id;
 update xero_sync_settings set sync_flight_charges=false,auto_queue_flight_invoices=false,auto_apply_verified_payments=false where id;
 update membership_settings set renewal_automation_enabled=false,application_invoicing_enabled=false;
 update xero_connection_settings set posting_enabled=p_enabled,connection_mode=case when p_enabled then 'posting' else 'inventory_only' end where id;
end $$;
revoke all on function public.set_flight_billing_enabled(boolean) from public,anon;
grant execute on function public.set_flight_billing_enabled(boolean) to authenticated,service_role;
create trigger audit_flight_billing_controls after update on public.financial_operation_controls for each row execute function public.admin_audit_trigger('Financial operation controls');
