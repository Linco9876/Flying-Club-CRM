create or replace function private.prepare_scoped_flight_billing() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare controls financial_operation_controls; type_name text; rate aircraft_rates; charge numeric; dual_hours numeric; solo_hours numeric;
begin
 select * into controls from financial_operation_controls where id;
 if not controls.flight_invoicing_enabled then return new; end if;
 if tg_op='UPDATE' then
  if old.created_at < controls.flight_billing_enabled_at or old.financial_capture_suppressed then return new; end if;
  if (old.xero_invoice_id is not null or exists(select 1 from xero_sync_queue where entity_id=old.id and payload->>'flight_billing_v1'='true' and status in ('processing','needs_review')))
    and (new.flight_billing_choice is distinct from old.flight_billing_choice or new.declared_topup is distinct from old.declared_topup
     or new.flight_type_id is distinct from old.flight_type_id or new.student_id is distinct from old.student_id
     or new.flight_duration is distinct from old.flight_duration or new.dual_time is distinct from old.dual_time
     or new.solo_time is distinct from old.solo_time or new.aircraft_id is distinct from old.aircraft_id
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
 if charge is null or charge<0 then raise exception 'The aircraft rate is invalid.'; end if;
 -- Existing split guard runs afterwards and preserves its approval requirements.
 new.calculated_cost:=round(charge,2); new.total_cost:=new.calculated_cost;
 new.payment_status:=case when charge=0 then 'free' else 'pending' end;
 return new;
end $$;
create or replace function private.queue_scoped_flight_billing() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare controls financial_operation_controls;
begin
 select * into controls from financial_operation_controls where id;
 if new.flight_billing_choice is null or not controls.flight_invoicing_enabled or new.created_at<controls.flight_billing_enabled_at or new.financial_capture_suppressed
   or coalesce(new.calculated_cost,0)<=0 or new.xero_invoice_id is not null
   or (new.charge_split_status is not null and new.charge_split_status<>'approved')
   or exists(select 1 from bookings where id=new.booking_id and trial_flight_voucher_id is not null) then return new; end if;
 if not exists(select 1 from xero_sync_queue where entity_id=new.id and payload->>'flight_billing_v1'='true') then
  insert into xero_sync_queue(entity_type,entity_id,action,status,priority,payload)
   values('flight_invoice',new.id,'create_invoice','pending',70,jsonb_build_object('flight_billing_v1',true,'reason','new_flight_log'));
 end if;
 return new;
end $$;

create or replace function private.guard_read_only_financial_write() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if auth.role() is distinct from 'service_role' and not coalesce((select billing_actions_enabled from financial_operation_controls where id),false) then
  if tg_table_name='flight_charge_split_approvals' and exists(select 1 from financial_operation_controls c join flight_logs f on f.id=new.flight_log_id where c.id and c.flight_invoicing_enabled and f.created_at>=c.flight_billing_enabled_at and f.flight_billing_choice is not null and not f.financial_capture_suppressed) then return new; end if;
  raise exception 'Read-only setup: billing and payment actions are disabled.';
 end if;
 if tg_op='DELETE' then return old; end if; return new;
end $$;
