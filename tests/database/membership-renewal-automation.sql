begin;
-- Transaction-local fixture only. No Xero API calls are made; all changes roll back.
update public.xero_connection_settings set expected_tenant_id=coalesce(expected_tenant_id,gen_random_uuid()::text) where id;
update public.xero_connection_settings set tenant_id=expected_tenant_id,posting_enabled=true,connection_mode='posting',refresh_token_ciphertext=coalesce(refresh_token_ciphertext,'rollback-test-placeholder') where id;
do $$
declare first_count integer; second_count integer; p public.membership_financial_periods; u uuid; payment_id uuid; token uuid:=gen_random_uuid();
begin
  perform public.prepare_membership_renewals('2027-05-31');
  select count(*) into first_count from public.membership_financial_periods where financial_year_start='2027-07-01';
  if first_count<>0 then raise exception 'Renewals prepared before 1 June'; end if;
  perform public.prepare_membership_renewals('2027-06-01');
  select count(*) into first_count from public.membership_financial_periods where financial_year_start='2027-07-01';
  if first_count=0 then raise exception 'No renewals prepared on 1 June'; end if;
  perform public.prepare_membership_renewals('2027-06-01');
  select count(*) into second_count from public.membership_financial_periods where financial_year_start='2027-07-01';
  if first_count<>second_count then raise exception 'Duplicate renewal periods'; end if;
  if exists(select 1 from public.membership_financial_periods where financial_year_start='2027-07-01' and (grace_expires_at at time zone 'Australia/Melbourne')::date<>'2027-08-30') then raise exception 'Wrong cancellation date'; end if;
  select fp.* into p from public.membership_financial_periods fp where fp.financial_year_start='2027-07-01' and fp.amount_due>0 limit 1;
  select user_id into u from public.club_memberships where id=p.membership_id;
  update public.membership_financial_periods set fee_disposition='invoiced',xero_invoice_id=gen_random_uuid(),xero_invoice_status='AUTHORISED',xero_amount_due=amount_due,xero_last_synced_at=now(),grace_expires_at=now()-interval '1 day',billing_sync_status='succeeded' where id=p.id returning * into p;
  if public.cease_unpaid_renewal(p.id) then raise exception 'Ceased without final notice'; end if;
  insert into public.membership_renewal_deliveries(dedup_key,period_id,user_id,stage,channel,status,sent_at) values('rollback-test-final',p.id,u,'final','email','sent',now()-interval '6 days');
  if public.cease_unpaid_renewal(p.id) then raise exception 'Ceased without final SMS'; end if;
  insert into public.membership_renewal_deliveries(dedup_key,period_id,user_id,stage,channel,status,sent_at) values('rollback-test-final-sms',p.id,u,'final','sms','sent',now()-interval '6 days');
  update public.membership_financial_periods set xero_sync_error='Unavailable' where id=p.id;
  if public.cease_unpaid_renewal(p.id) then raise exception 'Ceased during Xero error'; end if;
  update public.membership_financial_periods set xero_sync_error=null where id=p.id;
  insert into public.xero_invoice_portal_payments(user_id,xero_contact_id,xero_invoice_id,amount,currency,status) values(u,gen_random_uuid(),p.xero_invoice_id,150,'AUD','pending') returning id into payment_id;
  if public.cease_unpaid_renewal(p.id) then raise exception 'Ceased while payment pending'; end if;
  delete from public.xero_invoice_portal_payments where id=payment_id;
  if not public.claim_membership_invoice(p.xero_invoice_id::uuid,token) then raise exception 'First invoice lock failed'; end if;
  if public.claim_membership_invoice(p.xero_invoice_id::uuid,gen_random_uuid()) then raise exception 'Concurrent invoice lock allowed'; end if;
  if public.cease_unpaid_renewal(p.id) then raise exception 'Ceased during credit allocation'; end if;
  delete from public.membership_invoice_locks where invoice_id=p.xero_invoice_id::uuid ;
  if not public.cease_unpaid_renewal(p.id) then raise exception 'Unpaid renewal did not cease after verified final notice'; end if;
  if has_function_privilege('authenticated','public.cease_unpaid_renewal(uuid)','EXECUTE') then raise exception 'Members can invoke worker cessation'; end if;
end $$;
rollback;
