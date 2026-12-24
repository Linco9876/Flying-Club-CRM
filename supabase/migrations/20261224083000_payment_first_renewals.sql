-- Annual renewals are offers, separate from applications. No job or delivery is enabled here.
alter table public.membership_renewal_deliveries
 add column delivered_at timestamptz, add column checked_at timestamptz;
create index renewal_receipts_pending on public.membership_renewal_deliveries(checked_at nulls first)
 where channel='email' and status='sent' and delivered_at is null;
create table public.renewal_config (
  id boolean primary key default true check(id),
  highlights_from_year integer check(highlights_from_year >= 2028),
  account_name text, bsb text, account_number text,
  updated_by uuid references public.users(id), updated_at timestamptz default now()
);
insert into public.renewal_config(id) values(true);
create table public.renewal_guardians (
  membership_id uuid primary key references public.club_memberships(id),
  guardian_id uuid not null references public.users(id),
  verified_email text not null, verified_by uuid not null references public.users(id),
  verified_at timestamptz not null default now()
);
create table public.renewal_orders (
  id uuid primary key default gen_random_uuid(),
  period_id uuid not null references public.membership_financial_periods(id),
  actor_id uuid not null references public.users(id),
  member_id uuid not null references public.users(id),
  class_id uuid not null references public.membership_classes(id),
  method text not null check(method in ('bank','credit','card','becs')),
  fee integer not null check(fee>0), gift integer not null check(gift between 0 and 10000000),
  credit integer not null check(credit>=0 and credit<=fee+gift),
  recurring boolean not null default false, recurring_gift boolean not null default false,
  credit_first boolean not null default false, automatic boolean not null default false,
  state text not null check(state in ('starting','checkout','processing','received','posting','transfer','paid','failed','review')),
  session_id text unique, intent_id text unique, stripe_account text, checkout_url text,
  received_at timestamptz, checked_at timestamptz, xero_payment_id text, problem text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  check ((method='credit')=(fee+gift=credit)),
  check (not recurring or method in ('becs','card')),
  check (not recurring_gift or (recurring and gift>0)),
  check (not credit_first or recurring)
);
create unique index renewal_single_payment on public.renewal_orders(period_id) where state<>'failed';
create index renewal_work on public.renewal_orders(state, updated_at);
create table public.renewal_exits (
  id uuid primary key default gen_random_uuid(),
  membership_id uuid not null references public.club_memberships(id),
  member_id uuid not null references public.users(id), actor_id uuid not null references public.users(id),
  effective date not null, feedback text, available integer check(available>=0),
  donation integer not null default 0 check(donation>=0),
  refund integer not null default 0 check(refund>=0), sealed_bank text,
  status text not null check(status in ('review','requested','approved','processed','complete')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  notified_at timestamptz, notification_failed boolean not null default false,
  approved_by uuid references public.users(id), processed_by uuid references public.users(id),
  reference text, unique(membership_id),
  check ((available is null and donation+refund=0) or (available is not null and donation+refund=available)),
  check (refund=0 or sealed_bank is not null or status='processed')
);
create table public.renewal_activity (
  id uuid primary key default gen_random_uuid(), membership_id uuid not null references public.club_memberships(id),
  actor_id uuid references public.users(id), period_id uuid references public.membership_financial_periods(id),
  action text not null, created_at timestamptz not null default now()
);
create index renewal_activity_period on public.renewal_activity(period_id, created_at);
do $$ declare t text; begin
  foreach t in array array['renewal_config','renewal_guardians','renewal_orders','renewal_exits','renewal_activity'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

alter table public.membership_financial_periods add column payment_first boolean not null default false;
create function public.classify_renewal_offer() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
  new.payment_first := new.financial_year_start >= date '2027-07-01' and exists(
    select 1 from club_memberships m where m.id=new.membership_id
      and (m.commenced_at at time zone 'Australia/Melbourne')::date < new.financial_year_start
  );
  -- An older first-year donation preference is not consent to give every year.
  if new.payment_first and not exists(select 1 from membership_payment_preferences pref
        join club_memberships m on m.user_id=pref.user_id where m.id=new.membership_id
        and pref.auto_renew and pref.scholarship_recurring and pref.scholarship_contribution_enabled) then
    new.scholarship_contribution_amount:=0;
    new.amount_due:=new.membership_fee_amount;
  end if;
  return new;
end $$;
revoke all on function public.classify_renewal_offer() from public,anon,authenticated,service_role;
create trigger classify_renewal before insert on public.membership_financial_periods
for each row execute function public.classify_renewal_offer();
update public.membership_financial_periods p set payment_first=true from public.club_memberships m
where m.id=p.membership_id and p.financial_year_start>=date '2027-07-01'
 and (m.commenced_at at time zone 'Australia/Melbourne')::date < p.financial_year_start and p.xero_invoice_id is null;

-- Serialise checkout with cancellations. Never trust a fee from the browser.
create function public.begin_renewal_order(p_order jsonb) returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare m club_memberships; p membership_financial_periods; o renewal_orders; s membership_settings;
begin
  o:=jsonb_populate_record(null::renewal_orders,p_order);
  select * into s from membership_settings where id;
  select * into m from club_memberships where id=(select membership_id from membership_financial_periods where id=o.period_id) for update;
  select * into p from membership_financial_periods where id=o.period_id for update;
  if not found or s.renewal_automation_enabled is not true or not p.payment_first or p.financial_year_start<s.renewal_automation_start_date
    or m.legal_status<>'current' or m.user_id<>o.member_id or m.membership_class_id<>o.class_id
    or p.xero_invoice_id is not null or p.fee_disposition not in ('invoice_required','overdue')
    or p.membership_fee_amount*100 is distinct from o.fee or (o.gift>0 and (not s.scholarship_contribution_available or o.gift<s.scholarship_minimum_amount*100))
    or exists(select 1 from renewal_exits where membership_id=m.id)
    or exists(select 1 from membership_change_requests where membership_id=m.id and status in ('pending','approved') and applied_at is null)
    or (o.automatic and not exists(select 1 from membership_payment_preferences where user_id=m.user_id and auto_renew and authority_status='ready'))
  then raise exception 'Membership changed. Review the current terms.'; end if;
  if o.automatic and not exists(select 1 from membership_payment_preferences pref where pref.user_id=m.user_id
   and pref.updated_at=(p_order->>'authority')::timestamptz and pref.auto_renew and pref.authority_status='ready'
   and (o.gift=0 or (pref.scholarship_recurring and pref.scholarship_contribution_enabled and pref.scholarship_contribution_amount*100=o.gift))
   and (o.credit=0 or pref.use_credit_first)) then raise exception 'Payment consent changed'; end if;
  insert into renewal_orders(period_id,member_id,actor_id,class_id,method,fee,gift,credit,recurring,recurring_gift,credit_first,automatic,state,stripe_account)
    values(p.id,m.user_id,o.actor_id,o.class_id,o.method,o.fee,o.gift,o.credit,o.recurring,o.recurring_gift,o.credit_first,o.automatic,'starting',o.stripe_account) returning id into o.id;
  insert into renewal_activity(membership_id,actor_id,period_id,action) values(m.id,o.actor_id,p.id,'checkout_'||o.method);
  return o.id;
end $$;

create function public.record_renewal_exit(p_exit jsonb) returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare m club_memberships; x renewal_exits; today date:=(now() at time zone 'Australia/Melbourne')::date;
begin
  x:=jsonb_populate_record(null::renewal_exits,p_exit);
  select * into m from club_memberships where id=x.membership_id for update;
  if not found or m.legal_status<>'current' or m.user_id<>x.member_id or x.effective<today then raise exception 'Membership changed'; end if;
  if exists(select 1 from renewal_orders o join membership_financial_periods p on p.id=o.period_id
      where p.membership_id=m.id and o.state not in ('failed','paid')) then
    x.status:='review'; x.available:=null; x.refund:=0; x.donation:=0; x.sealed_bank:=null;
  end if;
  update renewal_orders o set state='review', problem='Cancellation during payment. Check for an open session, pending debit or unpaid invoice.', updated_at=now()
   from membership_financial_periods p where p.id=o.period_id and p.membership_id=m.id and o.state in ('starting','checkout','processing','received','transfer');
  insert into renewal_exits(membership_id,member_id,actor_id,effective,feedback,available,donation,refund,sealed_bank,status)
    values(m.id,m.user_id,x.actor_id,x.effective,left(x.feedback,500),x.available,x.donation,x.refund,x.sealed_bank,x.status) returning id into x.id;
  update membership_payment_preferences set auto_renew=false,use_credit_first=false,scholarship_recurring=false,updated_at=now() where user_id=m.user_id;
  update membership_payment_setup_sessions set status='cancelled',updated_at=now() where user_id=m.user_id and status='pending';
  insert into renewal_activity(membership_id,actor_id,action) values(m.id,x.actor_id,'cancel_requested');
  return x.id;
end $$;

-- Run from the existing worker, independently of the annual campaign. Keep paid history.
create function public.finish_renewal_exits() returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare x renewal_exits;
begin
  for x in select e.* from renewal_exits e join club_memberships m on m.id=e.membership_id
    where m.legal_status='current' and e.effective<=(now() at time zone 'Australia/Melbourne')::date for update of m skip locked
  loop
    update club_memberships set legal_status='resigned', ended_at=now(), end_reason='Member requested cancellation', updated_at=now() where id=x.membership_id;
    update membership_payment_preferences set auto_renew=false,use_credit_first=false,scholarship_recurring=false,updated_at=now() where user_id=x.member_id;
    update membership_financial_periods set fee_disposition='ceased', updated_at=now() where membership_id=x.membership_id
      and fee_disposition in ('invoice_required','overdue') and xero_invoice_id is null;
    insert into membership_status_events(membership_id,user_id,actor_id,event_type,details) values(x.membership_id,x.member_id,x.actor_id,'membership_cancelled',jsonb_build_object('exit',x.id));
  end loop;
end $$;
revoke all on function public.begin_renewal_order(jsonb),public.record_renewal_exit(jsonb),public.finish_renewal_exits() from public,anon,authenticated;
grant execute on function public.begin_renewal_order(jsonb),public.record_renewal_exit(jsonb),public.finish_renewal_exits() to service_role;

-- Unaccepted offers have no Xero document. Only lapse after the actual grace deadline
-- and five full days of final notice. A transfer or ambiguous collection always needs review.
create function public.expire_renewal_offer(p_id uuid) returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare p membership_financial_periods; m club_memberships;
begin
 select * into m from club_memberships where id=(select membership_id from membership_financial_periods where id=p_id) for update;
 select * into p from membership_financial_periods where id=p_id for update;
 if not found or not p.payment_first or p.grace_expires_at is null or p.grace_expires_at>now()
   or p.fee_disposition not in ('invoice_required','overdue') or p.xero_invoice_id is not null
   or m.legal_status<>'current' or p.xero_sync_error is not null
   or not exists(select 1 from membership_settings where id and renewal_automation_enabled)
   or exists(select 1 from renewal_exits where membership_id=m.id)
   or exists(select 1 from renewal_orders where period_id=p.id and state<>'failed')
   or exists(select 1 from membership_provider_payments where membership_period_id=p.id and status in ('pending','processing'))
   or not exists(select 1 from membership_renewal_deliveries where period_id=p.id and stage='final' and channel='sms' and status='sent')
   or not exists(select 1 from membership_renewal_deliveries where period_id=p.id and stage='final' and channel='email' and status='sent' and delivered_at<=now()-interval '5 days')
 then return false; end if;
 update club_memberships set legal_status='ceased_non_payment',ended_at=now(),end_reason='Unpaid after final notice',updated_at=now() where id=m.id;
 update membership_financial_periods set fee_disposition='ceased',updated_at=now() where id=p.id;
 update membership_payment_preferences set auto_renew=false,use_credit_first=false,updated_at=now() where user_id=m.user_id;
 insert into membership_status_events(membership_id,user_id,event_type,details) values(m.id,m.user_id,'membership_ceased_non_payment',jsonb_build_object('periodId',p.id));
 return true;
end $$;
revoke all on function public.expire_renewal_offer(uuid) from public,anon,authenticated;
grant execute on function public.expire_renewal_offer(uuid) to service_role;


-- A preference saved by a delayed Stripe event cannot undo a stop or resignation.
create function public.guard_renewal_authority() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if new.auto_renew and exists(
    select 1 from renewal_exits e join club_memberships m on m.id=e.membership_id
    where e.member_id=new.user_id and m.legal_status='current'
 ) then raise exception 'Membership cancellation pending'; end if;
 if new.auto_renew and new.consent_version='renewal-v2' and (
   (tg_op='UPDATE' and old.auto_renew=false and old.updated_at>new.consent_accepted_at)
   or exists(select 1 from renewal_activity a join club_memberships m on m.id=a.membership_id
     where m.user_id=new.user_id and a.action in ('stop_auto','cancel_requested') and a.created_at>=new.consent_accepted_at)
 ) then raise exception 'Authorisation withdrawn'; end if;
 return new;
end $$;
revoke all on function public.guard_renewal_authority() from public,anon,authenticated,service_role;
create trigger guard_renewal_consent before insert or update of auto_renew on public.membership_payment_preferences
 for each row execute function public.guard_renewal_authority();

insert into private.function_permission_manifest
(signature,function_name,classification,allowed_roles,security_definer,fixed_search_path,rationale,reviewed_at)
values
('public.classify_renewal_offer()','classify_renewal_offer','trigger_internal',array[]::text[],true,true,'Classify new annual offers on insert only.',current_date),
('public.guard_renewal_authority()','guard_renewal_authority','trigger_internal',array[]::text[],true,true,'Protect a newer stop request from delayed consent.',current_date),
('public.begin_renewal_order(p_order jsonb)','begin_renewal_order','service_worker',array['service_role'],true,true,'One validated checkout per member period.',current_date),
('public.record_renewal_exit(p_exit jsonb)','record_renewal_exit','service_worker',array['service_role'],true,true,'Record cancellation and stop future collection together.',current_date),
('public.finish_renewal_exits()','finish_renewal_exits','service_worker',array['service_role'],true,true,'Apply due resignations once.',current_date),
('public.expire_renewal_offer(p_id uuid)','expire_renewal_offer','service_worker',array['service_role'],true,true,'Require final notice and check payments before lapse.',current_date);
select private.assert_function_permission_manifest();
