-- Flight-only opt-in. The general billing switch remains off.
alter table public.financial_operation_controls add column flight_invoicing_enabled boolean not null default false,
 add column flight_prepaid_allocation_enabled boolean not null default false,
 add column flight_billing_enabled_at timestamptz;
alter table public.flight_logs add column flight_billing_choice text check (flight_billing_choice in ('prepaid','payg_credit','payg_no_credit','pending_topup','other')),
 add column declared_topup jsonb;
alter table public.account_transactions add column flight_credit_attempt_key text unique;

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
 if new.financial_capture_suppressed then return new; end if;
 if exists(select 1 from bookings where id=new.booking_id and trial_flight_voucher_id is not null) then return new; end if;
 select lower(name) into type_name from flight_types where id=new.flight_type_id;
 if type_name is null then raise exception 'Select a payment type before logging a billable flight.'; end if;
 new.flight_billing_choice:=coalesce(new.flight_billing_choice,case when replace(type_name,'-','') in ('prepaid','pre paid') then 'prepaid' else 'other' end);
 if new.flight_billing_choice in ('payg_credit','payg_no_credit') and type_name<>'payg' then raise exception 'The whole flight must use PAYG pricing.'; end if;
 if new.flight_billing_choice in ('prepaid','pending_topup') and replace(type_name,'-','') not in ('prepaid','pre paid') then raise exception 'Select the prepaid rate for prepaid billing.'; end if;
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
revoke all on function private.prepare_scoped_flight_billing() from public,anon,authenticated;
create trigger aa_prepare_scoped_flight_billing before insert or update on public.flight_logs for each row execute function private.prepare_scoped_flight_billing();

create function private.queue_scoped_flight_billing() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare controls financial_operation_controls;
begin
 select * into controls from financial_operation_controls where id;
 if not controls.flight_invoicing_enabled or new.created_at<controls.flight_billing_enabled_at or new.financial_capture_suppressed
   or coalesce(new.calculated_cost,0)<=0 or new.xero_invoice_id is not null
   or (new.charge_split_status is not null and new.charge_split_status<>'approved')
   or exists(select 1 from bookings where id=new.booking_id and trial_flight_voucher_id is not null) then return new; end if;
 if not exists(select 1 from xero_sync_queue where entity_id=new.id and payload->>'flight_billing_v1'='true') then
  insert into xero_sync_queue(entity_type,entity_id,action,status,priority,payload)
   values('flight_invoice',new.id,'create_invoice','pending',70,jsonb_build_object('flight_billing_v1',true,'reason','new_flight_log'));
 end if;
 return new;
end $$;
revoke all on function private.queue_scoped_flight_billing() from public,anon,authenticated;
create trigger queue_scoped_flight_billing after insert or update on public.flight_logs for each row execute function private.queue_scoped_flight_billing();

create function public.lease_scoped_flight_billing(p_worker_id text) returns setof public.xero_sync_queue language plpgsql security definer set search_path=public,pg_temp as $$
declare chosen uuid;
begin
 perform pg_advisory_xact_lock(hashtextextended('scoped-flight-billing-worker',0));
 if not exists(select 1 from financial_operation_controls where id and flight_invoicing_enabled) then return; end if;
 -- An expired lease is uncertain, not permission to repeat a financial write.
 update xero_sync_queue set status='needs_review',last_error='Flight billing worker timed out. Reconcile Xero before retrying.',updated_at=now()
  where payload->>'flight_billing_v1'='true' and status='processing' and lease_expires_at<now();
 if exists(select 1 from xero_sync_queue where payload->>'flight_billing_v1'='true' and status='processing') then return; end if;
 select q.id into chosen from xero_sync_queue q join xero_connection_settings c on c.id
  where q.payload->>'flight_billing_v1'='true' and q.status='pending' and q.next_attempt_at<=now()
   and q.tenant_id_snapshot=c.tenant_id and c.tenant_id=c.expected_tenant_id and c.posting_enabled and q.origin_verified
  order by q.created_at for update of q skip locked limit 1;
 return query update xero_sync_queue set status='processing',lease_token=gen_random_uuid(),leased_at=now(),lease_expires_at=now()+interval '5 minutes',worker_id=p_worker_id,attempts=attempts+1,updated_at=now() where id=chosen returning *;
end $$;
revoke all on function public.lease_scoped_flight_billing(text) from public,anon,authenticated;
grant execute on function public.lease_scoped_flight_billing(text) to service_role;

create function public.invoke_flight_billing_worker() returns bigint language plpgsql security definer set search_path=public,vault,net,pg_temp as $$
declare secret text; request bigint;
begin
 if not exists(select 1 from financial_operation_controls where id and flight_invoicing_enabled) or not exists(select 1 from xero_sync_queue where payload->>'flight_billing_v1'='true' and status in ('pending','processing') and next_attempt_at<=now()) then return null; end if;
 select decrypted_secret into secret from vault.decrypted_secrets where name='notification_push_worker_secret' limit 1;
 if nullif(secret,'') is null then return null; end if;
 select net.http_post(url:='https://kcfjnpngnouyvcuvfleu.supabase.co/functions/v1/flight-billing-worker',headers:=jsonb_build_object('Content-Type','application/json','X-Push-Worker-Secret',secret),body:='{}'::jsonb,timeout_milliseconds:=120000) into request;
 return request;
end $$;
revoke all on function public.invoke_flight_billing_worker() from public,anon,authenticated;
grant execute on function public.invoke_flight_billing_worker() to service_role;
select cron.schedule('bfc-flight-billing','* * * * *','select public.invoke_flight_billing_worker();');
