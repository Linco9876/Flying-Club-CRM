create or replace function public.set_billing_actions_enabled(p_enabled boolean,p_confirmation text) returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if not public.current_user_is_admin() or auth.jwt()->>'aal' is distinct from 'aal2' or not exists(select 1 from users where id=auth.uid() and is_active) then raise exception 'Active administrator with two-factor authentication required.'; end if;
 if p_enabled is null then raise exception 'Choose a billing mode.'; end if;
 if p_enabled and p_confirmation is distinct from 'ENABLE BILLING ACTIONS' then raise exception 'Type ENABLE BILLING ACTIONS to leave read-only setup.'; end if;
 update financial_operation_controls set billing_actions_enabled=p_enabled,updated_at=now(),updated_by=auth.uid() where id;
 insert into financial_operation_history(enabled,actor_id) values(p_enabled,auth.uid());
 -- Enabling manual actions never enables automatic billing or Xero posting.
 if not p_enabled then
  update membership_settings set renewal_automation_enabled=false where id=true;
  update xero_sync_settings set sync_flight_charges=false,auto_queue_flight_invoices=false,auto_apply_verified_payments=false where id=true;
  update xero_connection_settings set posting_enabled=false,connection_mode=case when tenant_id is null or disconnected_at is not null then 'disconnected' else 'inventory_only' end where id=true;
 end if;
end $$;
