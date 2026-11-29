-- Internal reasons and their revisions are readable only by staff using MFA.
create table public.flight_charge_split_notes (
 flight_log_id uuid primary key references public.flight_logs(id) deferrable initially deferred,
 reasons jsonb not null,
 history jsonb not null default '[]'
);
alter table public.flight_charge_split_notes enable row level security;
revoke all on public.flight_charge_split_notes from public,anon,authenticated;
grant select on public.flight_charge_split_notes to authenticated;
grant all on public.flight_charge_split_notes to service_role;
create policy "Staff read internal split reasons" on public.flight_charge_split_notes for select to authenticated
 using (auth.jwt()->>'aal'='aal2' and exists(select 1 from public.user_roles where user_id=auth.uid() and role in ('admin','instructor','senior_instructor')));
create or replace function private.guard_flight_charge_split() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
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
 if tg_op='INSERT' or new.charge_split is distinct from old.charge_split then
   insert into public.flight_charge_split_notes(flight_log_id,reasons,history)
   values(new.id,(select jsonb_agg(coalesce(r->'reason','null'::jsonb) order by n) from jsonb_array_elements(new.charge_split->'allocations') with ordinality a(r,n)),
     jsonb_build_array(jsonb_build_object('at',now(),'by',auth.uid(),'allocations',new.charge_split->'allocations')))
   on conflict(flight_log_id) do update set reasons=excluded.reasons,history=flight_charge_split_notes.history||excluded.history;
   new.charge_split:=jsonb_set(new.charge_split,'{allocations}',(select jsonb_agg(case when r->>'destination'='payment' then r-'reason' else jsonb_set(r,'{reason}','"Club-funded portion"') end order by n) from jsonb_array_elements(new.charge_split->'allocations') with ordinality a(r,n)));
 end if;
 new.payment_type:='Split charges';
 return new;
end $$;

create or replace function public.approve_flight_charge_split(p_flight_log_id uuid) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare f flight_logs; priced jsonb; original_plan jsonb; private_reasons jsonb;
begin
 if auth.jwt()->>'aal' is distinct from 'aal2' or not exists(select 1 from users u where u.id=auth.uid() and u.is_active and (u.role='admin' or exists(select 1 from user_roles r where r.user_id=u.id and r.role='admin'))) then raise exception 'An administrator with two-factor authentication must approve split charges.'; end if;
 select * into f from flight_logs where id=p_flight_log_id for update;
 if not found or f.charge_split is null then raise exception 'Split request not found.'; end if;
 if f.charge_split_status='approved' then return jsonb_build_object('alreadyApproved',true); end if;
 select reasons into private_reasons from flight_charge_split_notes where flight_log_id=f.id;
 if private_reasons is null then raise exception 'The internal split reasons could not be loaded.'; end if;
 original_plan:=jsonb_set(f.charge_split,'{allocations}',(select jsonb_agg(case when r->>'destination'='payment' then r else jsonb_set(r,'{reason}',coalesce(private_reasons->(n::int-1),'null'::jsonb)) end order by n) from jsonb_array_elements(f.charge_split->'allocations') with ordinality a(r,n)));
 priced:=private.price_flight_charge_split(original_plan,f.flight_duration,f.charge_split_gross);
 insert into flight_charge_split_approvals(flight_log_id,proposal,gross,flight_hours,member_amount,allocations,approved_by)
 values(f.id,f.charge_split,f.charge_split_gross,f.flight_duration,(priced->>'memberAmount')::numeric,priced->'rows',auth.uid());
 update flight_logs set charge_split_status='approved',calculated_cost=(priced->>'memberAmount')::numeric,total_cost=(priced->>'memberAmount')::numeric where id=f.id;
 return priced;
end $$;
