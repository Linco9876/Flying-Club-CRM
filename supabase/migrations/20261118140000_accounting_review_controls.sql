-- Billing controls requested by the administrator. No historical jobs are released.
update public.financial_operation_controls set flight_invoicing_enabled=false,flight_prepaid_allocation_enabled=false,billing_actions_enabled=false,updated_at=now() where id=true;
update public.membership_settings set application_invoicing_enabled=true,renewal_automation_enabled=false where id=true;
update public.xero_sync_settings set sync_account_topups=false,sync_gift_vouchers=false,sync_flight_charges=false,auto_queue_flight_invoices=false,auto_apply_verified_payments=false where id=true;

-- An approved snapshot cannot be extended after approval, either.
drop trigger if exists trg_prevent_approved_xero_mapping_change on public.xero_mapping_entries;
create trigger trg_prevent_approved_xero_mapping_change before insert or update or delete on public.xero_mapping_entries for each row execute function public.prevent_approved_xero_mapping_change();

create function private.protect_approved_accounting_review() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if old.status='approved' then raise exception 'Approved accounting reviews are immutable. Save and approve a new version.'; end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end $$;
revoke all on function private.protect_approved_accounting_review() from public,anon,authenticated;
create trigger protect_approved_accounting_review before update or delete on public.xero_mapping_versions for each row execute function private.protect_approved_accounting_review();
