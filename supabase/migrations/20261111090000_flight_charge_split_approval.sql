-- Split requests are operational records first. No financial side effects until
-- an MFA administrator approves the exact request, hours and gross price.
alter table public.flight_logs
  add column charge_split jsonb,
  add column charge_split_status text check (charge_split_status in ('pending','approved')),
  add column charge_split_gross numeric(12,2);

create table public.flight_charge_split_approvals (
  flight_log_id uuid primary key references public.flight_logs(id),
  proposal jsonb not null,
  gross numeric(12,2) not null,
  flight_hours numeric not null,
  member_amount numeric(12,2) not null,
  allocations jsonb not null,
  approved_by uuid not null references public.users(id),
  approved_at timestamptz not null default now()
);
alter table public.flight_charge_split_approvals enable row level security;
revoke all on public.flight_charge_split_approvals from public,anon,authenticated;
grant select on public.flight_charge_split_approvals to authenticated;
grant all on public.flight_charge_split_approvals to service_role;
create policy "Administrators inspect split approvals" on public.flight_charge_split_approvals for select to authenticated
 using (exists(select 1 from public.user_roles where user_id=auth.uid() and role='admin') and auth.jwt()->>'aal'='aal2');

create function private.price_flight_charge_split(p jsonb,hours numeric,gross numeric) returns jsonb
language plpgsql set search_path=public,pg_temp as $$
declare r jsonb; rows jsonb:='[]'; units numeric:=0; target numeric; scale numeric; amount numeric; used numeric:=0; member_amount numeric:=0; n int:=0; method uuid;
begin
 if coalesce(p->>'basis','') not in ('hours','amount') or jsonb_typeof(p->'allocations') is distinct from 'array' or hours<=0 or gross<=0 or hours is null or gross is null then raise exception 'Invalid split basis, flight time or price.'; end if;
 if jsonb_array_length(p->'allocations') not between 2 and 12 then raise exception 'Add between 2 and 12 allocations.'; end if;
 scale:=case when p->>'basis'='hours' then 1000 else 100 end;
 target:=round(case when p->>'basis'='hours' then hours else gross end*scale);
 for r in select value from jsonb_array_elements(p->'allocations') loop
   n:=n+1;
   if coalesce((r->>'value')::numeric,0)<=0 or (r->>'value')::numeric::text in ('NaN','Infinity','-Infinity') then raise exception 'Allocation values must be positive.'; end if;
   if coalesce(r->>'destination','') not in ('payment','maintenance','bfc_ops','complimentary') then raise exception 'Invalid split destination.'; end if;
   if r->>'destination'='payment' then
     method:=(r->>'paymentMethodId')::uuid;
     if not exists(select 1 from payment_methods where id=method and active and (system_key is null or system_key in ('pilot_account','stripe_card'))) then raise exception 'An allocated payment method is inactive or unsupported.'; end if;
   elsif length(trim(coalesce(r->>'reason','')))=0 then raise exception 'A reason is required for club-funded time.';
   end if;
   units:=units+round((r->>'value')::numeric*scale);
   amount:=case when n=jsonb_array_length(p->'allocations') then gross-used
     when p->>'basis'='amount' then round((r->>'value')::numeric,2)
     else round(gross*round((r->>'value')::numeric*scale)/target,2) end;
   if amount<=0 then raise exception 'Each allocation must be worth at least one cent.'; end if;
   used:=used+amount;
   if r->>'destination'='payment' then member_amount:=member_amount+amount; end if;
   rows:=rows||jsonb_build_array(r||jsonb_build_object('amount',amount));
 end loop;
 if units<>target then raise exception 'Split allocations must equal the full flight time or charge.'; end if;
 return jsonb_build_object('rows',rows,'memberAmount',member_amount,'gross',gross);
end $$;
revoke all on function private.price_flight_charge_split(jsonb,numeric,numeric) from public,anon,authenticated;

create function private.guard_flight_charge_split() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare approval flight_charge_split_approvals; priced jsonb; paid numeric;
begin
 if tg_op='UPDATE' and old.charge_split is not null then
   if new.charge_split is distinct from old.charge_split then
     if old.charge_split_status<>'pending' or new.charge_split is null or auth.jwt()->>'aal' is distinct from 'aal2'
       or not exists(select 1 from users u where u.id=auth.uid() and u.is_active and (u.role='admin' or exists(select 1 from user_roles r where r.user_id=u.id and r.role='admin'))) then
       raise exception 'Only an MFA administrator may revise a pending split. Approved splits are immutable.';
     end if;
     priced:=private.price_flight_charge_split(new.charge_split,old.flight_duration,old.charge_split_gross);
   end if;
   if new.flight_duration is distinct from old.flight_duration
      or new.dual_time is distinct from old.dual_time or new.solo_time is distinct from old.solo_time
      or new.flight_type_id is distinct from old.flight_type_id or new.student_id is distinct from old.student_id
      or new.aircraft_id is distinct from old.aircraft_id or new.charge_split_gross is distinct from old.charge_split_gross then
     raise exception 'Split billing details are locked. Resolve the split with an administrator before changing the flight or price.';
   end if;
 end if;
 if new.charge_split is null then
   if new.charge_split_status is not null or new.charge_split_gross is not null then raise exception 'A split request is required.'; end if;
   return new;
 end if;
 if new.financial_capture_suppressed then raise exception 'Connect a financial provider before requesting split charges.'; end if;
 if exists(select 1 from bookings where id=new.booking_id and trial_flight_voucher_id is not null) then raise exception 'Voucher flights must use the voucher payment workflow.'; end if;
 if tg_op='INSERT' or old.charge_split is null then
   if new.xero_invoice_id is not null or new.stripe_checkout_session_id is not null or exists(select 1 from account_transactions where flight_log_id=new.id) then raise exception 'Existing invoices or payments must be resolved before splitting.'; end if;
   new.charge_split_gross:=round(coalesce(new.calculated_cost,new.total_cost),2);
   priced:=private.price_flight_charge_split(new.charge_split,new.flight_duration,new.charge_split_gross);
 end if;
 select * into approval from flight_charge_split_approvals where flight_log_id=new.id;
 if found then
   if approval.proposal<>new.charge_split or approval.gross<>new.charge_split_gross or approval.flight_hours<>new.flight_duration then raise exception 'Split approval does not match this flight.'; end if;
   new.charge_split_status:='approved';
   new.total_cost:=approval.member_amount; new.calculated_cost:=approval.member_amount;
   select coalesce(sum(amount),0) into paid from account_transactions where flight_log_id=new.id and type='flight_charge' and verified_status='verified';
   new.payment_status:=case when approval.member_amount=0 then 'free' when paid>=approval.member_amount then 'paid' else 'pending' end;
 else
   if new.charge_split_status='approved' then raise exception 'Admin approval is required before charging.'; end if;
   new.charge_split_status:='pending'; new.total_cost:=0; new.calculated_cost:=0; new.payment_status:='pending';
   if new.xero_invoice_id is not null or new.xero_payment_id is not null or new.stripe_checkout_session_id is not null or new.stripe_payment_intent_id is not null then raise exception 'Split charges are awaiting admin approval.'; end if;
 end if;
 new.payment_type:='Split charges';
 return new;
end $$;
revoke all on function private.guard_flight_charge_split() from public,anon,authenticated;
create trigger ab_guard_flight_charge_split before insert or update on public.flight_logs for each row execute function private.guard_flight_charge_split();

create function public.approve_flight_charge_split(p_flight_log_id uuid) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare f flight_logs; priced jsonb;
begin
 if auth.jwt()->>'aal' is distinct from 'aal2' or not exists(select 1 from users u where u.id=auth.uid() and u.is_active and (u.role='admin' or exists(select 1 from user_roles r where r.user_id=u.id and r.role='admin'))) then raise exception 'An administrator with two-factor authentication must approve split charges.'; end if;
 select * into f from flight_logs where id=p_flight_log_id for update;
 if not found or f.charge_split is null then raise exception 'Split request not found.'; end if;
 if f.charge_split_status='approved' then return jsonb_build_object('alreadyApproved',true); end if;
 priced:=private.price_flight_charge_split(f.charge_split,f.flight_duration,f.charge_split_gross);
 insert into flight_charge_split_approvals(flight_log_id,proposal,gross,flight_hours,member_amount,allocations,approved_by)
 values(f.id,f.charge_split,f.charge_split_gross,f.flight_duration,(priced->>'memberAmount')::numeric,priced->'rows',auth.uid());
 update flight_logs set charge_split_status='approved',calculated_cost=(priced->>'memberAmount')::numeric,total_cost=(priced->>'memberAmount')::numeric where id=f.id;
 return priced;
end $$;
revoke all on function public.approve_flight_charge_split(uuid) from public,anon;
grant execute on function public.approve_flight_charge_split(uuid) to authenticated,service_role;

-- This guard is shared by direct transactions and payment-provider callbacks.
create function private.guard_split_payment_transaction() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare f flight_logs; cap numeric; paid numeric;
begin
 if new.flight_log_id is null or new.type<>'flight_charge' or new.verified_status='rejected' then return new; end if;
 select * into f from flight_logs where id=new.flight_log_id for update;
 if f.charge_split is null then return new; end if;
 if f.charge_split_status<>'approved' then raise exception 'Split charges are awaiting admin approval.'; end if;
 if new.user_id<>f.student_id then raise exception 'Payment must belong to the booked member.'; end if;
 select coalesce(sum((r->>'amount')::numeric),0) into cap from flight_charge_split_approvals a cross join lateral jsonb_array_elements(a.allocations) r
 where a.flight_log_id=f.id and r->>'destination'='payment' and r->>'paymentMethodId'=new.payment_method_id::text;
 select coalesce(sum(amount),0) into paid from account_transactions where flight_log_id=f.id and type='flight_charge' and verified_status<>'rejected' and payment_method_id=new.payment_method_id and id<>new.id;
 if new.amount<=0 or new.amount+paid>cap then raise exception 'Payment exceeds the approved allocation for this method.'; end if;
 return new;
end $$;
revoke all on function private.guard_split_payment_transaction() from public,anon,authenticated;
create trigger guard_split_payment_transaction before insert or update on public.account_transactions for each row execute function private.guard_split_payment_transaction();

-- A prepaid request is not a receipt until Xero has allocated real credit.
create function private.guard_prepaid_payment_confirmation() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if new.type='flight_charge' and new.verified_status='verified' and new.xero_payment_id is null
   and exists(select 1 from payment_methods where id=new.payment_method_id and system_key='pilot_account') then
   new.verified_status:='pending';
 end if;
 return new;
end $$;
revoke all on function private.guard_prepaid_payment_confirmation() from public,anon,authenticated;
create trigger guard_prepaid_payment_confirmation before insert or update on public.account_transactions for each row execute function private.guard_prepaid_payment_confirmation();

create function private.refresh_split_payment_status() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare paid numeric; f flight_logs;
begin
 if new.type<>'flight_charge' or new.flight_log_id is null then return new; end if;
 select * into f from flight_logs where id=new.flight_log_id for update;
 if f.charge_split is null and not exists(select 1 from payment_methods where id=new.payment_method_id and system_key='pilot_account') then return new; end if;
 select coalesce(sum(amount),0) into paid from account_transactions where flight_log_id=f.id and type='flight_charge' and verified_status='verified';
 update flight_logs set payment_status=case when coalesce(calculated_cost,0)>0 and paid>=calculated_cost then 'paid' else 'pending' end where id=f.id;
 return new;
end $$;
revoke all on function private.refresh_split_payment_status() from public,anon,authenticated;
create trigger refresh_split_payment_status after insert or update on public.account_transactions for each row execute function private.refresh_split_payment_status();

insert into private.function_permission_manifest(signature,function_name,classification,allowed_roles,security_definer,fixed_search_path,rationale,reviewed_at)
values('public.approve_flight_charge_split(p_flight_log_id uuid)','approve_flight_charge_split','staff_aal2',array['authenticated','service_role'],true,true,'Approve the exact split proposal with admin MFA; does not collect money.',current_date);
