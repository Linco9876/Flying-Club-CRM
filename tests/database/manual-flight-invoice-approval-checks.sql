insert into financial_operation_controls values(false,false);
insert into users values
 ('00000000-0000-4000-8000-000000000021','admin',true),
 ('00000000-0000-4000-8000-000000000022','instructor',true);
insert into bookings values
 ('00000000-0000-4000-8000-000000000031',null),
 ('00000000-0000-4000-8000-000000000032','00000000-0000-4000-8000-000000000033');
insert into flight_logs(id,booking_id,start_time,end_time,flight_duration,dual_time,solo_time) values
 ('00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000031','2026-12-01 00:00+11','2026-12-01 01:00+11',1,0,1),
 ('00000000-0000-4000-8000-000000000012',null,'2026-11-30 23:59+11','2026-12-01 00:59+11',1,0,1),
 ('00000000-0000-4000-8000-000000000013','00000000-0000-4000-8000-000000000032','2026-12-12 12:00+11','2026-12-12 13:00+11',1,0,1);

do $$
declare f constant uuid:='00000000-0000-4000-8000-000000000011';
        actor constant uuid:='00000000-0000-4000-8000-000000000021';
        instructor constant uuid:='00000000-0000-4000-8000-000000000022';
        invoice_id constant uuid:='00000000-0000-4000-8000-000000000041';
        token uuid:=gen_random_uuid();
        quote jsonb;
        review manual_flight_invoice_reviews;
begin
 if has_table_privilege('authenticated','manual_flight_invoice_reviews','select') or
    has_function_privilege('authenticated','claim_manual_flight_invoice_review(uuid,uuid,uuid,text,jsonb,text)','execute') then
   raise exception 'A client could read or approve a flight invoice directly';
 end if;

 begin
  update financial_operation_controls set flight_invoicing_enabled=true;
  raise exception 'Automatic invoicing could be enabled';
 exception when raise_exception then
  if sqlerrm <> 'Use Flight invoice approvals for the manual rollout.' then raise; end if;
 end;

 select jsonb_build_object('basis',private.manual_flight_invoice_basis(l),'mode','prepaid','totalCents',30000)
 into quote from flight_logs l where id=f;

 begin
  perform claim_manual_flight_invoice_review(f,instructor,token,'approve',quote);
  raise exception 'Instructor was able to approve';
 exception when raise_exception then
  if sqlerrm <> 'An active administrator is required.' then raise; end if;
 end;
 begin
  perform claim_manual_flight_invoice_review('00000000-0000-4000-8000-000000000012',actor,token,'approve',quote);
  raise exception 'A November flight entered December billing';
 exception when raise_exception then
  if sqlerrm <> 'This flight is outside the standard invoice approval workflow.' then raise; end if;
 end;
 begin
  perform claim_manual_flight_invoice_review(f,actor,token,'approve',jsonb_set(quote,'{basis}','[]'));
  raise exception 'A stale quote was approved';
 exception when raise_exception then
  if sqlerrm <> 'The flight changed after the preview. Review the updated amount.' then raise; end if;
 end;
 begin
  perform claim_manual_flight_invoice_review(
    '00000000-0000-4000-8000-000000000013',actor,token,'approve',
    (select jsonb_build_object('basis',private.manual_flight_invoice_basis(l)) from flight_logs l
     where id='00000000-0000-4000-8000-000000000013')
  );
  raise exception 'Voucher-backed flight approved';
 exception when raise_exception then
  if sqlerrm not like 'This flight already has a payment, voucher or separate split.%' then raise; end if;
 end;

 select * into review from claim_manual_flight_invoice_review(f,actor,token,'approve',quote);
 if review.status <> 'issuing' or review.operation_token <> token then raise exception 'Approval not persisted'; end if;
 begin
  perform claim_manual_flight_invoice_review(f,actor,gen_random_uuid(),'approve',quote);
  raise exception 'Concurrent approval succeeded';
 exception when raise_exception then
  if sqlerrm <> 'Another invoice action is running. Refresh and try again.' then raise; end if;
 end;
 begin
  update flight_logs set flight_duration=1.2 where id=f;
  raise exception 'Charge changed while a Xero invoice might be in flight';
 exception when raise_exception then
  if sqlerrm not like 'An invoice action is in progress.%' then raise; end if;
 end;
 update flight_logs set comments='Non-financial note' where id=f;
 update manual_flight_invoice_reviews set status='invoiced',xero_invoice_id=invoice_id::text,xero_amount_due_cents=0,operation_token=null where flight_log_id=f;
 perform set_config('request.jwt.claim.role','service_role',true);
 update flight_logs set xero_invoice_id=invoice_id::text,payment_status='paid' where id=f;
 perform set_config('request.jwt.claim.role','authenticated',true);
 update flight_logs set flight_duration=1.2,solo_time=1.2,payment_status='unpaid' where id=f;
 if not exists(select from manual_flight_invoice_reviews where flight_log_id=f and status='correction_required')
    or not exists(select from flight_logs where id=f and payment_status='paid') then
   raise exception 'Correction was not held or settlement was overwritten';
 end if;
 begin
  perform claim_manual_flight_invoice_review(f,actor,gen_random_uuid(),'credit');
  raise exception 'Credit was allowed during a correction';
 exception when raise_exception then
  if sqlerrm <> 'Review the prepaid invoice in Xero before applying further credit.' then raise; end if;
 end;
 begin
  delete from flight_logs where id=f;
  raise exception 'An invoiced flight log could be deleted';
 exception when raise_exception then
  if sqlerrm not like 'This flight has an invoice review.%' then raise; end if;
 end;
 if (select count(*) from manual_flight_invoice_events where flight_log_id=f) <> 2 then
   raise exception 'Approval and correction audit events are missing';
 end if;
 update flight_logs set start_time='2026-11-30 23:00+11' where id=f;
 select * into review from claim_manual_flight_invoice_review(f,actor,gen_random_uuid(),'refresh');
 if review.status<>'correction_required' or review.xero_invoice_id<>invoice_id::text then
   raise exception 'Correcting the date stranded an already approved invoice';
 end if;
end $$;
