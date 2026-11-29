create or replace function public.cease_unpaid_renewal(p_period_id uuid) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare p public.membership_financial_periods; v_user uuid; v_lock uuid:=gen_random_uuid();
begin
  select * into p from public.membership_financial_periods where id=p_period_id for update;
  if not found or p.xero_invoice_id is null then return false; end if;
  if not public.claim_membership_invoice(p.xero_invoice_id::uuid,v_lock) then return false; end if;
  if p.financial_year_start < (select renewal_automation_start_date from public.membership_settings where id)
    or p.fee_disposition not in ('invoiced','overdue') or p.grace_expires_at>now()
    or p.xero_sync_error is not null or p.xero_invoice_id is null
    or p.xero_last_synced_at is null or p.xero_last_synced_at<now()-interval '10 minutes'
    or coalesce(p.xero_amount_due,0)<=coalesce(p.scholarship_contribution_amount,0)+0.005
    or p.billing_sync_status in ('processing','queued','failed','needs_review')
    or exists(select 1 from public.xero_invoice_portal_payments pay where pay.xero_invoice_id=p.xero_invoice_id and pay.status in ('pending','needs_review'))
    or exists(select 1 from public.membership_provider_payments pay where pay.membership_period_id=p.id and pay.status in ('pending','processing'))
    or not exists(select 1 from public.membership_renewal_deliveries d where d.period_id=p.id and d.stage='final' and d.channel='email' and d.status='sent' and d.sent_at<=now()-interval '5 days')
    or not exists(select 1 from public.membership_renewal_deliveries d where d.period_id=p.id and d.stage='final' and d.channel='sms' and d.status='sent')
  then delete from public.membership_invoice_locks where invoice_id=p.xero_invoice_id::uuid and token=v_lock; return false; end if;
  update public.club_memberships set legal_status='ceased_non_payment',ended_at=now(),end_reason='Annual membership renewal remained unpaid after the final notice',updated_at=now()
  where id=p.membership_id and legal_status='current' returning user_id into v_user;
  if not found then delete from public.membership_invoice_locks where invoice_id=p.xero_invoice_id::uuid and token=v_lock; return false; end if;
  update public.membership_financial_periods set fee_disposition='ceased',updated_at=now() where id=p.id;
  update public.membership_payment_preferences set auto_renew=false,use_credit_first=false,updated_at=now() where user_id=v_user;
  insert into public.membership_status_events(membership_id,user_id,event_type,details)
  values(p.membership_id,v_user,'membership_ceased_non_payment',jsonb_build_object('periodId',p.id,'dueDate',p.due_date,'graceExpiredAt',p.grace_expires_at));
  delete from public.membership_invoice_locks where invoice_id=p.xero_invoice_id::uuid and token=v_lock;
  return true;
end $$;
