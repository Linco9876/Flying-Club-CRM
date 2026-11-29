-- Temporary, dated additions to aircraft pricing. No financial switches are changed.
create table public.aircraft_levies (
 id uuid primary key default gen_random_uuid(), aircraft_id uuid not null references public.aircraft(id),
 name text not null check(length(trim(name)) between 1 and 80),
 reason text not null check(length(trim(reason)) between 1 and 500),
 amount numeric(10,2) not null check(amount > 0 and amount < 100000),
 basis text not null check(basis in ('hour','flight')),
 starts_on date not null, ends_on date not null check(ends_on >= starts_on),
 flight_type_ids uuid[] not null check(cardinality(flight_type_ids)>0),
 enabled boolean not null default true, created_at timestamptz not null default now()
);
create index aircraft_levies_aircraft_idx on public.aircraft_levies(aircraft_id);
alter table public.aircraft_levies enable row level security;
revoke all on public.aircraft_levies from public, anon, authenticated;
grant select on public.aircraft_levies to anon, authenticated;
grant insert,update on public.aircraft_levies to authenticated;
grant all on public.aircraft_levies to service_role;
create policy "Read aircraft price levies" on public.aircraft_levies for select to anon,authenticated using(true);
create policy "Admin create levy" on public.aircraft_levies for insert to authenticated with check(
 auth.jwt()->>'aal'='aal2' and exists(select 1 from public.users u where u.id=auth.uid() and u.is_active and (u.role='admin' or exists(select 1 from public.user_roles r where r.user_id=u.id and r.role='admin'))));
create policy "Admin update levy" on public.aircraft_levies for update to authenticated using(
 auth.jwt()->>'aal'='aal2' and exists(select 1 from public.users u where u.id=auth.uid() and u.is_active and (u.role='admin' or exists(select 1 from public.user_roles r where r.user_id=u.id and r.role='admin')))) with check(
 auth.jwt()->>'aal'='aal2' and exists(select 1 from public.users u where u.id=auth.uid() and u.is_active and (u.role='admin' or exists(select 1 from public.user_roles r where r.user_id=u.id and r.role='admin'))));
create function private.audit_aircraft_levy() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
 insert into admin_audit_log(actor_id,action,area,table_name,record_id,record_label,old_data,new_data,changed_fields,metadata)
 values(auth.uid(),tg_op,'Aircraft levies','aircraft_levies',new.id::text,new.name,case when tg_op='UPDATE' then to_jsonb(old) end,to_jsonb(new),array[]::text[],jsonb_build_object('aircraft_id',new.aircraft_id));
 return new;
end $$;
create trigger audit_aircraft_levies after insert or update on public.aircraft_levies for each row execute function private.audit_aircraft_levy();
create function private.validate_aircraft_levy() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if exists(select 1 from flight_types ft where ft.id=any(new.flight_type_ids) and (ft.name ~* '\m(tif|trial|voucher)\M' or exists(select 1 from trial_flight_voucher_products vp where vp.flight_type_id=ft.id))) then raise exception 'Trial flights and vouchers are excluded from aircraft levies.'; end if;
 if new.aircraft_id='00000000-0000-4000-8000-000000000001' then raise exception 'Aircraft levies apply to fleet aircraft only.'; end if;
 if exists(
   select 1 from unnest(new.flight_type_ids) as selected(flight_type_id)
   where not exists(select 1 from flight_types ft where ft.id=selected.flight_type_id and ft.active)
 ) then raise exception 'Choose active payment types.'; end if;
 return new;
end $$;
create trigger validate_aircraft_levy before insert or update on public.aircraft_levies for each row execute function private.validate_aircraft_levy();

alter table public.flight_logs add column aircraft_levy_snapshot jsonb not null default '[]', add column aircraft_levy_amount numeric(12,2) not null default 0;
create function private.snapshot_aircraft_levies() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare rate aircraft_rates; day date; quoted numeric:=new.aircraft_levy_amount;
begin
 if tg_op='UPDATE' then
   -- An administrative price change must never silently reprice an existing flight.
   if old.aircraft_levy_amount>0 and (new.aircraft_id is distinct from old.aircraft_id or new.flight_type_id is distinct from old.flight_type_id or new.start_time is distinct from old.start_time or new.flight_duration is distinct from old.flight_duration) then
     raise exception 'This flight has a saved levy. Resolve any billing and re-log the flight to change its aircraft, payment type, date or hours.';
   end if;
   new.aircraft_levy_snapshot:=old.aircraft_levy_snapshot; new.aircraft_levy_amount:=old.aircraft_levy_amount; return new;
 end if;
 new.aircraft_levy_snapshot:='[]'; new.aircraft_levy_amount:=0;
 if new.financial_capture_suppressed or coalesce(new.flight_duration,0)<=0 then return new; end if;
 if exists(select 1 from bookings where id=new.booking_id and trial_flight_voucher_id is not null) then return new; end if;
 if exists(select 1 from flight_types ft where ft.id=new.flight_type_id and (ft.name ~* '\m(tif|trial|voucher)\M' or exists(select 1 from trial_flight_voucher_products vp where vp.flight_type_id=ft.id))) then return new; end if;
 select * into rate from aircraft_rates where aircraft_id=new.aircraft_id and flight_type_id=new.flight_type_id;
 if not found or rate.charge_type in ('free','not_used') then return new; end if;
 day:=(new.start_time at time zone 'Australia/Sydney')::date;
 select coalesce(jsonb_agg(to_jsonb(l)),'[]'), round(coalesce(sum(l.amount * case when l.basis='hour' then new.flight_duration else 1 end),0),2)
 into new.aircraft_levy_snapshot,new.aircraft_levy_amount from aircraft_levies l
 where l.aircraft_id=new.aircraft_id and l.enabled and day between l.starts_on and l.ends_on and new.flight_type_id=any(l.flight_type_ids);
 if quoted is distinct from new.aircraft_levy_amount then raise exception 'Aircraft levies have changed. Reload the flight log and review the price before saving.'; end if;
 return new;
end $$;
create trigger a0_snapshot_aircraft_levies before insert or update on public.flight_logs for each row execute function private.snapshot_aircraft_levies();
-- The authoritative scoped billing calculation includes the saved levy before
-- the existing split approval guard allocates its gross amount.
create or replace function private.prepare_scoped_flight_billing() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare controls financial_operation_controls; type_name text; rate aircraft_rates; charge numeric; dual_hours numeric; solo_hours numeric;
begin
 select * into controls from financial_operation_controls where id;
 if not controls.flight_invoicing_enabled then return new; end if;
 if tg_op='UPDATE' then
  if old.created_at < controls.flight_billing_enabled_at or old.financial_capture_suppressed then return new; end if;
  if (old.xero_invoice_id is not null or exists(select 1 from xero_sync_queue where entity_id=old.id and payload->>'flight_billing_v1'='true' and status in ('pending','processing','needs_review')))
    and (new.flight_billing_choice is distinct from old.flight_billing_choice or new.declared_topup is distinct from old.declared_topup
     or new.flight_type_id is distinct from old.flight_type_id or new.student_id is distinct from old.student_id
     or new.flight_duration is distinct from old.flight_duration or new.dual_time is distinct from old.dual_time
     or new.solo_time is distinct from old.solo_time or new.aircraft_id is distinct from old.aircraft_id
     or new.instructor_id is distinct from old.instructor_id or new.passengers is distinct from old.passengers
     or new.start_time is distinct from old.start_time or new.end_time is distinct from old.end_time
     or new.calculated_cost is distinct from old.calculated_cost) then
    raise exception 'Billing is already being processed. An administrator must reconcile the invoice before changing its charge.';
  end if;
  return new;
 end if;
 if new.financial_capture_suppressed or new.flight_billing_choice is null then return new; end if;
 if exists(select 1 from bookings where id=new.booking_id and trial_flight_voucher_id is not null) then return new; end if;
 select lower(name) into type_name from flight_types where id=new.flight_type_id;
 if type_name is null then raise exception 'Select a payment type before logging a billable flight.'; end if;
 new.flight_billing_choice:=coalesce(new.flight_billing_choice,case when replace(type_name,'-','') in ('prepaid','pre paid') then 'prepaid' else 'other' end);
 if new.flight_billing_choice in ('payg_credit','payg_no_credit') and type_name<>'payg' then raise exception 'The whole flight must use PAYG pricing.'; end if;
 if new.flight_billing_choice in ('prepaid','pending_topup') and replace(type_name,'-','') not in ('prepaid','pre paid') then raise exception 'Select the prepaid rate for prepaid billing.'; end if;
 if replace(type_name,'-','') in ('prepaid','pre paid') and new.flight_billing_choice not in ('prepaid','pending_topup') then raise exception 'Prepaid pricing requires verified credit or a declared top-up.'; end if;
 if new.flight_billing_choice='pending_topup' then
  if coalesce((new.declared_topup->>'amount')::numeric,0)<=0 or nullif(trim(new.declared_topup->>'method'),'') is null
    or length(trim(coalesce(new.declared_topup->>'reference','')))<3 or nullif(new.declared_topup->>'paidOn','') is null then
   raise exception 'Record the top-up amount, method, payment date and receipt/reference before bypassing the credit check.';
  end if;
  new.declared_topup:=new.declared_topup || jsonb_build_object('recordedBy',auth.uid(),'recordedAt',now(),'verification','pending');
 elsif new.declared_topup is not null then raise exception 'A declared top-up requires the pending-top-up option.';
 end if;
 select * into rate from aircraft_rates where aircraft_id=new.aircraft_id and flight_type_id=new.flight_type_id;
 if not found then raise exception 'No aircraft rate is configured for this payment type.'; end if;
 dual_hours:=greatest(0,coalesce(new.dual_time,0)); solo_hours:=greatest(0,coalesce(new.solo_time,0));
 charge:=case when rate.charge_type in ('free','not_used') then 0
  when rate.charge_type='flat' then case when new.instructor_id is null then rate.solo_rate else rate.dual_rate end
  when rate.charge_type='per_pax' then (case when new.instructor_id is null then rate.solo_rate else rate.dual_rate end)*greatest(1,coalesce(new.passengers,1))
  when dual_hours+solo_hours>0 and abs(dual_hours+solo_hours-new.flight_duration)<=0.051 then rate.dual_rate*dual_hours+rate.solo_rate*solo_hours
  else (case when new.instructor_id is null then rate.solo_rate else rate.dual_rate end)*new.flight_duration end;
 if rate.charge_type not in ('free','not_used') then charge:=charge+coalesce(rate.flat_surcharge,0)+case when extract(isodow from new.start_time at time zone 'Australia/Sydney') in (6,7) then coalesce(rate.weekend_surcharge,0) else 0 end; end if;
 charge:=charge+new.aircraft_levy_amount;
 if charge is null or charge<0 then raise exception 'The aircraft rate is invalid.'; end if;
 -- Existing split guard runs afterwards and preserves its approval requirements.
 new.calculated_cost:=round(charge,2); new.total_cost:=new.calculated_cost;
 new.payment_status:=case when charge=0 then 'free' else 'pending' end;
 return new;
end $$;
