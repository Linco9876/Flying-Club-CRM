begin;
do $$
declare fid uuid; uid uuid; actor uuid; tid uuid; method uuid;
begin
 select id into actor from users where is_active and role='admin' limit 1;
 select id into method from payment_methods where system_key='pilot_account' limit 1;
 select l.id,l.student_id into fid,uid from flight_logs l where l.charge_split is null and l.student_id is not null and l.xero_invoice_id is null and not exists(select 1 from account_transactions where flight_log_id=l.id) limit 1;
 perform set_config('request.jwt.claims',jsonb_build_object('role','service_role','sub',actor,'aal','aal2')::text,true);
 insert into account_transactions(user_id,type,amount,flight_log_id,payment_method_id,verified_status,description,xero_sync_status) values(uid,'flight_charge',330,fid,method,'pending','Rollback allocation recovery','needs_review') returning id into tid;
 begin
 perform recover_verified_credit_allocation(tid,gen_random_uuid()::text,gen_random_uuid()::text,gen_random_uuid()::text,actor,'{"invoiceId":"wrong","amountCents":33000}'::jsonb);
 raise exception 'Unlinked invoice was recovered';
 exception when others then if sqlerrm not like '%Receipt, tenant, invoice or amount changed%' then raise; end if; end;
 if exists(select 1 from payment_allocation_recoveries where transaction_id=tid) or exists(select 1 from account_transactions where id=tid and verified_status='verified') then raise exception 'Failed recovery changed receipt'; end if;
 if exists(select 1 from xero_sync_settings where sync_flight_charges or auto_queue_flight_invoices or auto_apply_verified_payments) or exists(select 1 from xero_connection_settings where posting_enabled) then raise exception 'Automatic billing changed'; end if;
end $$;
rollback;
