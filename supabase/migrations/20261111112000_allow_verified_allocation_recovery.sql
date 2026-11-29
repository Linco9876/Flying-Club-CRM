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
