begin;
update public.financial_operation_controls set flight_invoicing_enabled=true,flight_prepaid_allocation_enabled=true,flight_billing_enabled_at=now()-interval '1 second' where id;
update public.xero_connection_settings set posting_enabled=true,connection_mode='posting' where id;
create temporary table test_flight_billing (like public.flight_logs including defaults);
create trigger prepare_test before insert or update on test_flight_billing for each row execute function private.prepare_scoped_flight_billing();
create trigger queue_test after insert or update on test_flight_billing for each row execute function private.queue_scoped_flight_billing();
do $$
declare r aircraft_rates; pp uuid; payg uuid; fid uuid; blocked boolean; expected numeric; leased xero_sync_queue;
begin
 select id into pp from flight_types where name='Pre-Paid'; select id into payg from flight_types where name='PAYG';
 select * into strict r from aircraft_rates where flight_type_id=payg and charge_type='tach' and solo_rate>0 limit 1;
 expected:=round(r.solo_rate+coalesce(r.flat_surcharge,0),2);
 insert into test_flight_billing(id,booking_id,aircraft_id,start_time,flight_duration,solo_time,dual_time,flight_type_id,flight_billing_choice,financial_capture_suppressed,calculated_cost,created_at)
 values(gen_random_uuid(),gen_random_uuid(),r.aircraft_id,'2026-11-18T00:00:00Z',1,1,0,payg,'payg_credit',false,0.01,now()) returning id into fid;
 if (select calculated_cost from test_flight_billing where id=fid)<>expected then raise exception 'Client price was not replaced with whole-flight PAYG'; end if;
 if (select count(*) from xero_sync_queue where entity_id=fid and payload->>'flight_billing_v1'='true')<>1 then raise exception 'New flight was not queued exactly once'; end if;
 update test_flight_billing set comments='Retry test' where id=fid;
 if (select count(*) from xero_sync_queue where entity_id=fid)<>1 then raise exception 'Duplicate queue item'; end if;
 select * into leased from lease_scoped_flight_billing('rollback-test');
 if leased.entity_id<>fid then raise exception 'Wrong job leased'; end if;
 if exists(select 1 from lease_scoped_flight_billing('second-worker')) then raise exception 'Concurrent processing allowed'; end if;
 blocked:=false; begin update test_flight_billing set calculated_cost=0 where id=fid; exception when others then blocked:=true; end;
 if not blocked then raise exception 'In-flight price edit accepted'; end if;
 blocked:=false; begin
 insert into test_flight_billing(booking_id,aircraft_id,flight_type_id,flight_billing_choice,financial_capture_suppressed) values(gen_random_uuid(),r.aircraft_id,pp,'other',false);
 exception when others then blocked:=true; end;
 if not blocked then raise exception 'Prepaid bypass without declaration accepted'; end if;
 blocked:=false; begin
 insert into test_flight_billing(booking_id,aircraft_id,flight_type_id,flight_billing_choice,financial_capture_suppressed,declared_topup) values(gen_random_uuid(),r.aircraft_id,pp,'pending_topup',false,'{"amount":1000}');
 exception when others then blocked:=true; end;
 if not blocked then raise exception 'Incomplete declaration accepted'; end if;
 select * into strict r from aircraft_rates where flight_type_id=pp and charge_type='tach' and solo_rate>0 limit 1;
 insert into test_flight_billing(id,booking_id,aircraft_id,start_time,flight_duration,solo_time,dual_time,flight_type_id,flight_billing_choice,financial_capture_suppressed,declared_topup,created_at)
 values(gen_random_uuid(),gen_random_uuid(),r.aircraft_id,'2026-11-18T00:00:00Z',1,1,0,pp,'pending_topup',false,'{"amount":1000,"method":"Tyro EFTPOS","reference":"receipt 123","paidOn":"2026-11-18"}',now()) returning id into fid;
 if (select payment_status from test_flight_billing where id=fid)<>'pending' or (select declared_topup->>'verification' from test_flight_billing where id=fid)<>'pending' then raise exception 'Declaration incorrectly verified'; end if;
 if (select declared_topup->>'recordedAt' from test_flight_billing where id=fid) is null then raise exception 'Declaration audit timestamp missing'; end if;
 insert into test_flight_billing(id,booking_id,aircraft_id,created_at,calculated_cost,financial_capture_suppressed) values(gen_random_uuid(),gen_random_uuid(),r.aircraft_id,now(),200,false) returning id into fid;
 if exists(select 1 from xero_sync_queue where entity_id=fid) then raise exception 'Import without explicit billing choice was queued'; end if;
 if (select billing_actions_enabled from financial_operation_controls where id) then raise exception 'General billing was enabled'; end if;
end $$;
rollback;
select 'PASS: server pricing, one queue job, serial lease, edit lock, prepaid bypass rejection, declaration audit, imports excluded, general billing off. All test changes rolled back.' result;

