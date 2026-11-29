-- Run inside BEGIN/ROLLBACK after the migration. No committed member changes.
create temporary table test_prepaid_receipts(type text,verified_status text,xero_payment_id text,payment_method_id uuid);
create trigger test_prepaid_guard before insert or update on test_prepaid_receipts for each row execute function private.guard_prepaid_payment_confirmation();
insert into test_prepaid_receipts values('flight_charge','verified',null,(select id from public.payment_methods where system_key='pilot_account' limit 1));
do $$ begin if (select verified_status from test_prepaid_receipts)<>'pending' then raise exception 'Unconfirmed prepaid marked paid'; end if; end $$;
update test_prepaid_receipts set xero_payment_id='credit-allocation:test',verified_status='verified';
do $$ begin if (select verified_status from test_prepaid_receipts)<>'verified' then raise exception 'Confirmed credit not accepted'; end if; end $$;
do $$
declare fid uuid; actor uuid; method uuid; student uuid; p jsonb; f public.flight_logs; blocked boolean; result jsonb; prepaid uuid; tid uuid;
begin
 select id into actor from public.users where role='admin' and is_active limit 1;
 select id into method from public.payment_methods where active and name='Cash' limit 1;
 select l.id,l.student_id into fid,student from public.flight_logs l
 join public.bookings b on b.id=l.booking_id
 where not l.financial_capture_suppressed and l.aircraft_id<>'00000000-0000-0000-0000-000000000001'::uuid
 and l.xero_invoice_id is null and l.stripe_checkout_session_id is null and l.stripe_payment_intent_id is null
 and l.xero_payment_id is null and b.trial_flight_voucher_id is null and l.student_id is not null
 and not exists(select 1 from public.account_transactions where flight_log_id=l.id) limit 1;
 if fid is null or method is null or actor is null then raise exception 'No rollback fixture available'; end if;
 p:=jsonb_build_object('basis','hours','allocations',jsonb_build_array(jsonb_build_object('destination','payment','paymentMethodId',method,'value',1.1),jsonb_build_object('destination','bfc_ops','value',0.3,'reason','Rollback test')));
 perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated','aal','aal1')::text,true);
 update public.flight_logs set flight_duration=1.4,dual_time=0,solo_time=1.4,calculated_cost=420,total_cost=420,charge_split=p where id=fid;
 select * into f from public.flight_logs where id=fid;
 if f.charge_split_status<>'pending' or f.calculated_cost<>0 or f.flight_duration<>1.4 then raise exception 'Pending hold failed'; end if;
 if f.charge_split::text like '%Rollback test%' then raise exception 'Internal reason leaked to the flight log'; end if;
 blocked:=false;
 begin perform public.approve_flight_charge_split(fid); exception when others then blocked:=true; end;
 if not blocked then raise exception 'MFA bypass'; end if;
 blocked:=false;
 begin update public.flight_logs set charge_split_status='approved' where id=fid; exception when others then blocked:=true; end;
 if not blocked then raise exception 'Forged approval accepted'; end if;
 blocked:=false;
 begin insert into public.account_transactions(user_id,type,amount,flight_log_id,payment_method_id,verified_status,description) values(student,'flight_charge',330,fid,method,'verified','Rollback test'); exception when others then blocked:=true; end;
 if not blocked then raise exception 'Payment before approval accepted'; end if;
 blocked:=false;
 begin update public.flight_logs set charge_split=jsonb_set(p,'{allocations,1,reason}','"Unauthorised revision"') where id=fid; exception when others then blocked:=true; end;
 if not blocked then raise exception 'Kiosk revision bypass'; end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated','aal','aal2')::text,true);
 update public.flight_logs set charge_split=jsonb_set(p,'{allocations,1,reason}','"Admin revised reason"') where id=fid;
 if (select jsonb_array_length(history) from public.flight_charge_split_notes where flight_log_id=fid)<>2 then raise exception 'Reason revision audit missing'; end if;
 result:=public.approve_flight_charge_split(fid);
 if (result->>'memberAmount')::numeric<>330 then raise exception 'Incorrect member charge'; end if;
 result:=public.approve_flight_charge_split(fid);
 if (result->>'alreadyApproved')::boolean is not true then raise exception 'Approval not idempotent'; end if;
 select * into f from public.flight_logs where id=fid;
 if f.flight_duration<>1.4 or f.calculated_cost<>330 or f.charge_split_gross<>420 then raise exception 'Flight or price corrupted'; end if;
 update public.flight_logs set payment_status='paid' where id=fid;
 if (select payment_status from public.flight_logs where id=fid)<>'pending' then raise exception 'Paid without receipt'; end if;
 blocked:=false;
 begin update public.flight_logs set charge_split=null where id=fid; exception when others then blocked:=true; end;
 if not blocked then raise exception 'Approved split removed'; end if;
 insert into public.account_transactions(user_id,type,amount,flight_log_id,payment_method_id,verified_status,description) values(student,'flight_charge',330,fid,method,'verified','Rollback test');
 blocked:=false;
 begin insert into public.account_transactions(user_id,type,amount,flight_log_id,payment_method_id,verified_status,description) values(student,'flight_charge',1,fid,method,'verified','Rollback duplicate'); exception when others then blocked:=true; end;
 if not blocked then raise exception 'Overcharge accepted'; end if;
 if (select payment_status from public.flight_logs where id=fid)<>'paid' then raise exception 'Receipt did not settle member portion'; end if;
 if has_function_privilege('anon','public.approve_flight_charge_split(uuid)','execute') then raise exception 'Anonymous approval permission'; end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',gen_random_uuid(),'role','authenticated','aal','aal1')::text,true);
 execute 'set local role authenticated';
 if exists(select 1 from public.flight_charge_split_notes where flight_log_id=fid) then raise exception 'Member can read internal reasons'; end if;
 execute 'reset role';
end $$;
select 'Split holds, MFA, forged approval, exact allocation, duplicate approval, immutable hours and overcharge checks passed' as result;
