create table public.financial_operation_controls (
 id boolean primary key default true check(id),
 billing_actions_enabled boolean not null default false,
 updated_at timestamptz not null default now(),
 updated_by uuid references public.users(id)
);
insert into public.financial_operation_controls(id) values(true);
create table public.financial_operation_history (
 id uuid primary key default gen_random_uuid(), enabled boolean not null,
 actor_id uuid not null references public.users(id), created_at timestamptz not null default now()
);
alter table public.financial_operation_controls enable row level security;
alter table public.financial_operation_history enable row level security;
create policy authenticated_read on public.financial_operation_controls for select to authenticated using(true);
create policy admin_read on public.financial_operation_history for select to authenticated using(public.current_user_is_admin());
revoke all on public.financial_operation_controls,public.financial_operation_history from anon,authenticated;
grant select on public.financial_operation_controls,public.financial_operation_history to authenticated;
grant all on public.financial_operation_controls,public.financial_operation_history to service_role;
create function public.set_billing_actions_enabled(p_enabled boolean,p_confirmation text) returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if not public.current_user_is_admin() or auth.jwt()->>'aal' is distinct from 'aal2' or not exists(select 1 from users where id=auth.uid() and is_active) then raise exception 'Active administrator with two-factor authentication required.'; end if;
 if p_enabled is null then raise exception 'Choose a billing mode.'; end if;
 if p_enabled and p_confirmation is distinct from 'ENABLE BILLING ACTIONS' then raise exception 'Type ENABLE BILLING ACTIONS to leave read-only setup.'; end if;
 update financial_operation_controls set billing_actions_enabled=p_enabled,updated_at=now(),updated_by=auth.uid() where id;
 insert into financial_operation_history(enabled,actor_id) values(p_enabled,auth.uid());
 -- Enabling manual actions never enables automatic billing or Xero posting.
 if not p_enabled then
  update membership_settings set renewal_automation_enabled=false;
  update xero_sync_settings set sync_flight_charges=false,auto_queue_flight_invoices=false,auto_apply_verified_payments=false;
  update xero_connection_settings set posting_enabled=false,connection_mode=case when tenant_id is null or disconnected_at is not null then 'disconnected' else 'inventory_only' end;
 end if;
end $$;
revoke all on function public.set_billing_actions_enabled(boolean,text) from public,anon;
grant execute on function public.set_billing_actions_enabled(boolean,text) to authenticated,service_role;

-- Verified local links are audited, and do not create or change a Xero contact.
create table public.xero_contact_link_history (
 id uuid primary key default gen_random_uuid(), user_id uuid not null references users(id),
 tenant_id text not null, contact_id text not null, previous_contact_id text,
 contact_name text, contact_email text, actor_id uuid not null references users(id), created_at timestamptz not null default now()
);
alter table public.xero_contact_link_history enable row level security;
create policy admin_read on public.xero_contact_link_history for select to authenticated using(public.current_user_is_admin());
revoke all on public.xero_contact_link_history from anon,authenticated;
grant select on public.xero_contact_link_history to authenticated;
grant all on public.xero_contact_link_history to service_role;
create function public.link_verified_xero_contact(p_user_id uuid,p_tenant_id text,p_contact_id text,p_name text,p_email text,p_actor_id uuid) returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare previous text;
begin
 if nullif(trim(p_contact_id),'') is null then raise exception 'Missing contact ID.'; end if;
 if not exists(select 1 from xero_connection_settings where id and tenant_id=p_tenant_id and expected_tenant_id=p_tenant_id and disconnected_at is null) then raise exception 'Connect the verified Xero organisation first.'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_tenant_id||':'||p_contact_id,0));
 select xero_contact_id into previous from users where id=p_user_id for update;
 if not found then raise exception 'Portal member not found.'; end if;
 if exists(select 1 from users where id<>p_user_id and xero_contact_id=p_contact_id and is_active) then raise exception 'This Xero contact is already linked to another active portal member.'; end if;
 insert into xero_contact_link_history(user_id,tenant_id,contact_id,previous_contact_id,contact_name,contact_email,actor_id) values(p_user_id,p_tenant_id,p_contact_id,previous,p_name,p_email,p_actor_id);
 update users set xero_contact_id=p_contact_id,xero_contact_name=p_name,xero_contact_email=p_email,xero_contact_linked_at=now(),xero_contact_sync_status='linked',xero_contact_sync_error=null where id=p_user_id;
end $$;
revoke all on function public.link_verified_xero_contact(uuid,text,text,text,text,uuid) from public,anon,authenticated;
grant execute on function public.link_verified_xero_contact(uuid,text,text,text,text,uuid) to service_role;

create function private.guard_read_only_financial_write() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if auth.role() is distinct from 'service_role' and not coalesce((select billing_actions_enabled from financial_operation_controls where id),false) then raise exception 'Read-only setup: billing and payment actions are disabled.'; end if;
 if tg_op='DELETE' then return old; end if; return new;
end $$;
revoke all on function private.guard_read_only_financial_write() from public,anon,authenticated;
create trigger aaa_read_only_financial_write before insert or update or delete on public.account_transactions for each row execute function private.guard_read_only_financial_write();
create trigger aaa_read_only_split_approval before insert on public.flight_charge_split_approvals for each row execute function private.guard_read_only_financial_write();

insert into private.function_permission_manifest(signature,function_name,classification,allowed_roles,security_definer,fixed_search_path,rationale,reviewed_at) values
('public.set_billing_actions_enabled(p_enabled boolean, p_confirmation text)','set_billing_actions_enabled','staff_aal2',array['authenticated','service_role'],true,true,'Explicit active admin MFA opt-in for financial actions; automation remains off.',current_date),
('public.link_verified_xero_contact(p_user_id uuid, p_tenant_id text, p_contact_id text, p_name text, p_email text, p_actor_id uuid)','link_verified_xero_contact','service_worker',array['service_role'],true,true,'Save a server-verified existing Xero contact link with audit history.',current_date);
update public.xero_sync_settings set sync_flight_charges=false,auto_queue_flight_invoices=false,auto_apply_verified_payments=false;
update public.xero_connection_settings set posting_enabled=false,connection_mode=case when tenant_id is null or disconnected_at is not null then 'disconnected' else 'inventory_only' end;

create or replace function public.bind_new_xero_reference_to_tenant()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  changed_reference boolean;
  connection_row public.xero_connection_settings%rowtype;
begin
  select exists (
    select 1
    from jsonb_each_text(to_jsonb(new)) as field(key, value)
    where field.key like 'xero\_%\_id' escape '\'
      and field.key <> 'xero_tenant_id'
      and nullif(btrim(field.value), '') is not null
      and (
        tg_op = 'INSERT'
        or nullif(btrim(to_jsonb(old) ->> field.key), '') is distinct from
           nullif(btrim(field.value), '')
      )
  ) into changed_reference;

  if not changed_reference then
    return new;
  end if;

  select * into connection_row
  from public.xero_connection_settings
  where id = true;

  if tg_table_name='users' and auth.role()='service_role'
    and connection_row.tenant_id=connection_row.expected_tenant_id
    and connection_row.disconnected_at is null
    and exists(select 1 from public.xero_contact_link_history h where h.user_id=(to_jsonb(new)->>'id')::uuid and h.contact_id=to_jsonb(new)->>'xero_contact_id' and h.tenant_id=connection_row.tenant_id) then
    new.xero_tenant_id:=connection_row.tenant_id;
    new.xero_origin_verified:=true;
    return new;
  end if;

  -- A server-verified recovery only attaches an existing Xero allocation. It
  -- must remain possible during posting containment without enabling billing.
  if tg_table_name='account_transactions' and auth.role()='service_role'
    and connection_row.tenant_id is not null
    and connection_row.tenant_id=connection_row.expected_tenant_id
    and exists (
      select 1 from public.payment_allocation_recoveries r
      where r.transaction_id=(to_jsonb(new)->>'id')::uuid
        and r.tenant_id=connection_row.tenant_id
        and to_jsonb(new)->>'xero_payment_id'='credit-allocation:'||r.allocation_id
        and to_jsonb(new)->>'xero_invoice_id'=r.evidence->>'invoiceId'
        and round((to_jsonb(new)->>'amount')::numeric*100)=(r.evidence->>'amountCents')::numeric
    ) then
    new.xero_tenant_id:=connection_row.tenant_id;
    new.xero_origin_verified:=true;
    return new;
  end if;

  if connection_row.posting_enabled is not true
    or connection_row.tenant_id is null
    or connection_row.expected_tenant_id is null
    or connection_row.tenant_id <> connection_row.expected_tenant_id then
    raise exception 'Cannot store a new Xero identifier while posting is contained or the tenant is not verified.';
  end if;

  new.xero_tenant_id := connection_row.tenant_id;
  new.xero_origin_verified := true;
  return new;
end;
$$;

update public.membership_settings set renewal_automation_enabled=false;
