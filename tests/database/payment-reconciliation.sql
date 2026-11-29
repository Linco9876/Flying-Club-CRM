begin;
set local role service_role;
do $$
declare c uuid; r payment_reconciliation_cases; e jsonb;
begin
 e:=jsonb_build_object('eventId','evt_reconciliation_test_1','account','acct_test_fixture','mode','test','objectId','re_test_fixture','kind','refund','paymentIntentId','pi_test_fixture','amountCents',3000,'currency','aud','status','pending','created',100);
 c:=record_payment_reversal(e);
 perform record_payment_reversal(e||'{"eventId":"evt_reconciliation_pending","objectId":"re_pending_fixture"}'::jsonb);
 perform record_payment_reversal(e);
 if (select count(*) from payment_reconciliation_history where case_id=c)<>1 then raise exception 'Duplicate delivery created history twice'; end if;
 perform record_payment_reversal(e||'{"eventId":"evt_reconciliation_test_2","created":102,"status":"succeeded"}'::jsonb);
 perform record_payment_reversal(e||'{"eventId":"evt_reconciliation_test_3","created":101,"status":"pending"}'::jsonb);
 select * into r from payment_reconciliation_cases where id=c;
 if r.provider_status<>'succeeded' or r.last_event_created<>102 then raise exception 'Stale event overwrote current status'; end if;
 if (select count(*) from payment_reconciliation_history where case_id=c)<>3 then raise exception 'History missing'; end if;
 if exists(select 1 from account_transactions where description like '%re_test_fixture%') then raise exception 'Refund made wallet credit'; end if;
 if has_function_privilege('authenticated','public.record_payment_reversal(jsonb)','execute') then raise exception 'Client can forge provider event'; end if;
 if has_function_privilege('authenticated','public.recover_verified_credit_allocation(uuid,text,text,text,uuid,jsonb)','execute') then raise exception 'Client can forge credit verification'; end if;
 if has_table_privilege('authenticated','payment_reconciliation_cases','update') then raise exception 'Client can bypass reconciliation RPC'; end if;
end $$;
reset role;
-- A normal member cannot see the cases or resolve them.
select set_config('request.jwt.claims','{"role":"authenticated","aal":"aal2","sub":"00000000-0000-0000-0000-000000000001"}',true);
set local role authenticated;
do $$
begin
 if exists(select 1 from payment_reconciliation_cases) then raise exception 'Non-admin can see financial cases'; end if;
 begin
 perform resolve_payment_reconciliation('00000000-0000-0000-0000-000000000001','Explained outcome','Xero ref',now());
 raise exception 'Expected admin denial';
 exception when others then if sqlerrm not like '%Administrator two-factor%' then raise; end if; end;
end $$;
reset role;
-- Admin AAL2 can resolve a final case and the explanation is retained.
select set_config('request.jwt.claims',jsonb_build_object('role','authenticated','aal','aal2','sub',(select user_id from user_roles where role='admin' limit 1))::text,true);
set local role authenticated;
do $$
declare c payment_reconciliation_cases;
begin
 select * into c from payment_reconciliation_cases where object_id='re_test_fixture';
 if c.id is null then raise exception 'Admin cannot read cases'; end if;
 begin
 perform resolve_payment_reconciliation(c.id,'Verified provider and books','TEST-REFERENCE',c.updated_at-interval '1 second');
 raise exception 'Stale reconciliation accepted';
 exception when others then if sqlerrm not like '%This case changed%' then raise; end if; end;
 begin
 perform resolve_payment_reconciliation((select id from payment_reconciliation_cases where object_id='re_pending_fixture'),'Refund still processing','TEST-REFERENCE',(select updated_at from payment_reconciliation_cases where object_id='re_pending_fixture'));
 raise exception 'Pending refund resolved early';
 exception when others then if sqlerrm not like '%final provider status%' then raise; end if; end;
 perform resolve_payment_reconciliation(c.id,'Verified refund and recorded Xero adjustment','TEST-REFERENCE',c.updated_at);
 if not exists(select 1 from payment_reconciliation_history where case_id=c.id and detail->>'action'='manual_reconciliation') then raise exception 'Resolution audit missing'; end if;
end $$;
reset role;
set local role service_role;
do $$
declare c uuid;
begin
 c:=record_payment_reversal('{"eventId":"evt_reconciliation_test_4","account":"acct_test_fixture","mode":"test","objectId":"re_test_fixture","kind":"refund","paymentIntentId":"pi_test_fixture","amountCents":3000,"currency":"aud","status":"failed","created":103}'::jsonb);
 if not exists(select 1 from payment_reconciliation_cases where id=c and status='open') then raise exception 'Changed provider outcome did not reopen review'; end if;
end $$;
rollback;
