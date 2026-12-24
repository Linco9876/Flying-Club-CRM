-- Self-contained regression in a disposable empty PostgreSQL database. No external extensions.
\set ON_ERROR_STOP on
begin;
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema private;
create table private.function_permission_manifest(signature text primary key,function_name text,classification text,allowed_roles text[],security_definer boolean,fixed_search_path boolean,rationale text,reviewed_at date);
-- Validate every fixture role against the new grants.
create function private.assert_function_permission_manifest() returns void language plpgsql as $$
declare r record; a text;
begin
 for r in select * from private.function_permission_manifest loop
   foreach a in array array['anon','authenticated','service_role'] loop
    if has_function_privilege(a,(select oid from pg_proc where proname=r.function_name and pronamespace='public'::regnamespace),'execute') is distinct from (a=any(r.allowed_roles)) then raise exception 'privileges %',r.signature;end if;
   end loop;
 end loop;
end $$;
create table users(id uuid primary key);
create table membership_classes(id uuid primary key);
create table membership_settings(id boolean primary key,renewal_automation_enabled boolean,renewal_automation_start_date date, scholarship_contribution_available boolean,scholarship_minimum_amount numeric);
create table club_memberships(id uuid primary key,user_id uuid,membership_class_id uuid,legal_status text,commenced_at timestamptz,ended_at timestamptz,end_reason text,updated_at timestamptz);
create table membership_financial_periods(id uuid primary key,membership_id uuid,financial_year_start date,fee_disposition text,membership_fee_amount numeric,xero_invoice_id text,updated_at timestamptz,grace_expires_at timestamptz,xero_sync_error text,amount_due numeric,scholarship_contribution_amount numeric default 25);
create table membership_change_requests(membership_id uuid,status text,applied_at timestamptz);
create table membership_payment_preferences(user_id uuid,auto_renew boolean,scholarship_recurring boolean,use_credit_first boolean,authority_status text,updated_at timestamptz,consent_version text,consent_accepted_at timestamptz,scholarship_contribution_enabled boolean,scholarship_contribution_amount numeric);
create table membership_payment_setup_sessions(user_id uuid,status text,updated_at timestamptz);
create table membership_status_events(membership_id uuid,user_id uuid,actor_id uuid,event_type text,details jsonb);
create table membership_provider_payments(membership_period_id uuid,status text);
create table membership_renewal_deliveries(period_id uuid,stage text,channel text,status text,sent_at timestamptz);
\ir ../../supabase/migrations/20261224083000_payment_first_renewals.sql
do $$
declare
 u uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); p uuid:=gen_random_uuid();
 v uuid:=gen_random_uuid(); p2 uuid:=gen_random_uuid(); o jsonb; x uuid; f boolean;
begin
 if has_table_privilege('authenticated','public.renewal_exits','SELECT') or has_function_privilege('authenticated','public.begin_renewal_order(jsonb)','EXECUTE') or has_function_privilege('anon','public.record_renewal_exit(jsonb)','EXECUTE') then raise exception 'exposed billing state';end if;
 insert into users values (u);
 insert into membership_classes values (c);
 insert into membership_settings values(true,false,'2027-06-01',true,1);
 insert into club_memberships values(m,u,c,'current','2026-01-01'),(v,u,c,'current','2027-07-01');
 insert into membership_payment_preferences values(u,true,true,true,'ready');
 insert into membership_financial_periods(id,membership_id,financial_year_start,fee_disposition,membership_fee_amount,grace_expires_at)
 values(p,m,'2027-07-01','invoice_required',150,now()-interval '1 day'),(p2,v,'2027-07-01','invoice_required',150,now()-interval '1 day');
 if (select scholarship_contribution_amount from membership_financial_periods where id=p)<>0 then raise exception 'one-off donation recurred';end if;
 if (select payment_first from membership_financial_periods where id=p2) or not (select payment_first from membership_financial_periods where id=p) then raise exception 'incorrect annual classification'; end if;
 o:=jsonb_build_object('member_id',u,'actor_id',u,'period_id',p,'class_id',c,'method','bank','fee',15000,'gift',0,'credit',0,'recurring',false,'credit_first',false,'recurring_gift',false,'automatic',false);
 begin perform begin_renewal_order(o);raise exception 'paused bypass';exception when raise_exception then if sqlerrm='paused bypass' then raise;end if;end;
 update membership_settings set renewal_automation_enabled=true where id;
 begin perform begin_renewal_order(o||'{"fee":10}');raise exception 'fee bypass';exception when raise_exception then if sqlerrm='fee bypass' then raise;end if;end;
 insert into membership_change_requests values(m,'pending',null);
 begin perform begin_renewal_order(o);raise exception 'class bypass';exception when raise_exception then if sqlerrm='class bypass' then raise;end if;end;
 delete from membership_change_requests;
 if expire_renewal_offer(p) then raise exception 'expired without notice';end if;
 insert into membership_renewal_deliveries values(p,'final','email','sent',now()-interval '6 days');
 if expire_renewal_offer(p) then raise exception 'expired without sms';end if;
 insert into membership_renewal_deliveries values(p,'final','sms','sent',now());
 x:=begin_renewal_order(o);
 begin perform begin_renewal_order(o); raise exception 'duplicate';exception when unique_violation then null;end;
 if expire_renewal_offer(p) then raise exception 'expired while payment pending';end if;
 update renewal_orders set state='failed' where id=x;
 x:=begin_renewal_order(o||'{"method":"credit","credit":15000}');
 if (select xero_invoice_id from membership_financial_periods where id=p) is not null then raise exception 'premature invoice';end if;
 perform record_renewal_exit(jsonb_build_object('membership_id',m,'member_id',u,'actor_id',u,'effective',(now() at time zone 'Australia/Melbourne')::date,'available',3000,'donation',3000,'refund',0,'status','requested'));
 if not exists(select 1 from renewal_exits where membership_id=m and status='review' and donation=0) then raise exception 'payment race';end if;
 if exists(select 1 from membership_payment_preferences where auto_renew or use_credit_first or scholarship_recurring) then raise exception 'authorisation retained';end if;
 begin update membership_payment_preferences set auto_renew=true;raise exception 'stale authorisation restored';exception when raise_exception then if sqlerrm='stale authorisation restored' then raise;end if;end;
 perform finish_renewal_exits();perform finish_renewal_exits();
 if not exists(select 1 from club_memberships where id=m and legal_status='resigned') or (select count(*) from membership_status_events)<>1 then raise exception 'resignation not once';end if;
 update club_memberships set commenced_at='2026-01-01' where id=v;
 update membership_financial_periods set payment_first=true where id=p2;
 insert into membership_renewal_deliveries values(p2,'final','email','sent',now()-interval '6 days'),(p2,'final','sms','sent',now());
 if expire_renewal_offer(p2) then raise exception 'expired on unverified email';end if;
 update membership_renewal_deliveries set delivered_at=sent_at where channel='email';
 if not expire_renewal_offer(p2) or expire_renewal_offer(p2) then raise exception 'lapse not once';end if;
 m:=gen_random_uuid(); p:=gen_random_uuid();
 insert into club_memberships values(m,u,c,'current','2026-01-01');
 insert into membership_financial_periods(id,membership_id,financial_year_start,fee_disposition,membership_fee_amount) values(p,m,'2027-07-01','paid',150);
 x:=record_renewal_exit(jsonb_build_object('membership_id',m,'member_id',u,'actor_id',u,'effective',current_date+7,'available',3000,'donation',1000,'refund',2000,'sealed_bank','sealed-demo','status','requested'));
 perform finish_renewal_exits();
 if (select legal_status from club_memberships where id=m)<>'current' then raise exception 'ended early';end if;
 update renewal_exits set effective=(now() at time zone 'Australia/Melbourne')::date where id=x;
 perform finish_renewal_exits();
 if (select legal_status from club_memberships where id=m)<>'resigned' or (select fee_disposition from membership_financial_periods where id=p)<>'paid' then raise exception 'lost paid history';end if;
 update renewal_exits set status='processed',sealed_bank=null,reference='test only' where id=x;
 if exists(select 1 from renewal_exits where id=x and sealed_bank is not null) then raise exception 'details retained';end if;
end $$;
rollback;
