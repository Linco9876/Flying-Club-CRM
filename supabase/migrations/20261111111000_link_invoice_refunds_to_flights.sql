create or replace function public.record_payment_reversal(p_event jsonb) returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare c payment_reconciliation_cases; f flight_logs; eid text:=p_event->>'eventId';
begin
 perform pg_advisory_xact_lock(hashtextextended((p_event->>'account')||':'||(p_event->>'mode')||':'||(p_event->>'objectId'),0));
 select case_id into c.id from payment_reconciliation_history where event_id=eid;
 if found then return c.id; end if;
 select * into f from flight_logs where (stripe_payment_intent_id=p_event->>'paymentIntentId' or (nullif(p_event->>'invoiceId','') is not null and xero_invoice_id=p_event->>'invoiceId')) and stripe_mode=p_event->>'mode' limit 1;
 insert into payment_reconciliation_cases(provider,provider_account,mode,object_id,kind,payment_intent_id,flight_log_id,user_id,invoice_id,amount_cents,currency,provider_status,last_event_created)
 values('stripe',p_event->>'account',p_event->>'mode',p_event->>'objectId',p_event->>'kind',p_event->>'paymentIntentId',f.id,f.student_id,coalesce(f.xero_invoice_id,nullif(p_event->>'invoiceId','')),(p_event->>'amountCents')::bigint,p_event->>'currency',p_event->>'status',(p_event->>'created')::bigint)
 on conflict(provider,provider_account,mode,object_id) do nothing;
 select * into c from payment_reconciliation_cases where provider='stripe' and provider_account=p_event->>'account' and mode=p_event->>'mode' and object_id=p_event->>'objectId' for update;
 -- Every delivery is audited. Older deliveries cannot overwrite newer state.
 if (p_event->>'created')::bigint>=c.last_event_created then
 update payment_reconciliation_cases set
 amount_cents=(p_event->>'amountCents')::bigint,provider_status=p_event->>'status',last_event_created=(p_event->>'created')::bigint,
 flight_log_id=coalesce(f.id,c.flight_log_id),user_id=coalesce(f.student_id,c.user_id),invoice_id=coalesce(f.xero_invoice_id,c.invoice_id),
 status=case when c.provider_status is distinct from p_event->>'status' or c.amount_cents<>(p_event->>'amountCents')::bigint then 'open' else c.status end,
 updated_at=now() where id=c.id;
 end if;
 insert into payment_reconciliation_history(case_id,event_id,detail) values(c.id,eid,p_event);
 return c.id;
end $$;
