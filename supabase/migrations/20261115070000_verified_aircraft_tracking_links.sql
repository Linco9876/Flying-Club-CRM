create table public.xero_verified_aircraft_tracking_options (
 tenant_id text not null,
 category_id text not null,
 category_name text not null,
 option_id text not null,
 option_name text not null,
 verified_at timestamptz not null default now(),
 primary key (tenant_id, category_id, option_id)
);
alter table public.xero_verified_aircraft_tracking_options enable row level security;
revoke all on public.xero_verified_aircraft_tracking_options from public, anon, authenticated;
grant select, insert, update, delete on public.xero_verified_aircraft_tracking_options to service_role;
comment on table public.xero_verified_aircraft_tracking_options is 'Privileged live-Xero verification evidence for linking existing aircraft tracking options without enabling financial posting.';
do $$
declare definition text;
begin
 definition:=pg_get_functiondef('public.bind_new_xero_reference_to_tenant()'::regprocedure);
 definition:=replace(definition, '  if connection_row.posting_enabled is not true', '
  -- Reference-only relinks to a verified live option do not enable billing.
  if tg_table_name=''aircraft''
    and connection_row.tenant_id=connection_row.expected_tenant_id
    and connection_row.disconnected_at is null
    and exists (
      select 1 from public.xero_verified_aircraft_tracking_options v
      where v.tenant_id=connection_row.tenant_id
        and v.category_id=to_jsonb(new)->>''xero_tracking_category_id''
        and v.option_id=to_jsonb(new)->>''xero_tracking_option_id''
        and v.category_name=to_jsonb(new)->>''xero_tracking_category_name''
        and v.option_name=to_jsonb(new)->>''xero_tracking_option_name''
        and v.verified_at > now()-interval ''1 hour''
    ) then
      new.xero_tenant_id:=connection_row.tenant_id;
      new.xero_origin_verified:=true;
      return new;
  end if;

  if connection_row.posting_enabled is not true');
 if definition not like '%Reference-only relinks%' then raise exception 'Could not install verified tracking reference guard'; end if;
 execute definition;
end $$;
