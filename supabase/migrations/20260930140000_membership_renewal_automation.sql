-- Annual renewal automation starts with the next renewal, not historical debts.
alter table public.membership_settings
  add column renewal_automation_enabled boolean not null default true,
  add column renewal_automation_start_date date not null default '2027-06-01',
  add column renewal_worker_lease_until timestamptz;
alter table public.membership_payment_preferences
  add column use_credit_first boolean not null default false,
  add column scholarship_recurring boolean not null default false;
alter table public.membership_financial_periods
  add column renewal_checked_at timestamptz,
  add column renewal_error text;
create table public.membership_renewal_deliveries (
  id uuid primary key default gen_random_uuid(),
  dedup_key text not null unique,
  period_id uuid references public.membership_financial_periods(id),
  user_id uuid not null references public.users(id),
  stage text not null,
  channel text not null check(channel in ('email','sms')),
  status text not null default 'queued' check(status in ('queued','sending','sent','failed','unknown','skipped')),
  payload jsonb not null default '{}',
  provider_id text,
  error text,
  attempted_at timestamptz,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.membership_renewal_deliveries enable row level security;
create policy "Admins read renewal deliveries" on public.membership_renewal_deliveries for select to authenticated using(public.current_user_is_admin() and coalesce(auth.jwt()->>'aal','')='aal2');
grant select on public.membership_renewal_deliveries to authenticated;
grant all on public.membership_renewal_deliveries to service_role;

create function public.claim_membership_renewal_worker() returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  update public.membership_settings set renewal_worker_lease_until=now()+interval '5 minutes'
  where id and (renewal_worker_lease_until is null or renewal_worker_lease_until<now());
  return found;
end $$;
revoke all on function public.claim_membership_renewal_worker() from public,anon,authenticated;
grant execute on function public.claim_membership_renewal_worker() to service_role;

create function public.cease_unpaid_renewal(p_period_id uuid) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare p public.membership_financial_periods; v_user uuid;
begin
  select * into p from public.membership_financial_periods where id=p_period_id for update;
  if not found or p.financial_year_start < (select renewal_automation_start_date from public.membership_settings where id)
    or p.fee_disposition not in ('invoiced','overdue') or p.grace_expires_at>now()
    or p.xero_sync_error is not null or p.xero_invoice_id is null
    or p.xero_last_synced_at is null or p.xero_last_synced_at<now()-interval '10 minutes'
    or coalesce(p.xero_amount_due,0)<=coalesce(p.scholarship_contribution_amount,0)+0.005
    or p.billing_sync_status in ('processing','queued','failed','needs_review')
    or exists(select 1 from public.xero_invoice_portal_payments pay where pay.xero_invoice_id=p.xero_invoice_id and pay.status='pending')
    or exists(select 1 from public.membership_provider_payments pay where pay.membership_period_id=p.id and pay.status in ('pending','processing'))
    or not exists(select 1 from public.membership_renewal_deliveries d where d.period_id=p.id and d.stage='final' and d.channel='email' and d.status='sent' and d.sent_at<=now()-interval '5 days')
  then return false; end if;
  update public.club_memberships set legal_status='ceased_non_payment',ended_at=now(),end_reason='Annual membership renewal remained unpaid after the final notice',updated_at=now()
  where id=p.membership_id and legal_status='current' returning user_id into v_user;
  if not found then return false; end if;
  update public.membership_financial_periods set fee_disposition='ceased',updated_at=now() where id=p.id;
  update public.membership_payment_preferences set auto_renew=false,use_credit_first=false,updated_at=now() where user_id=v_user;
  insert into public.membership_status_events(membership_id,user_id,event_type,details)
  values(p.membership_id,v_user,'membership_ceased_non_payment',jsonb_build_object('periodId',p.id,'dueDate',p.due_date,'graceExpiredAt',p.grace_expires_at));
  return true;
end $$;
revoke all on function public.cease_unpaid_renewal(uuid) from public,anon,authenticated;
grant execute on function public.cease_unpaid_renewal(uuid) to service_role;

CREATE OR REPLACE FUNCTION public.prepare_membership_renewals(p_as_of date DEFAULT CURRENT_DATE)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_settings public.membership_settings%rowtype;
  v_current_start date;
  v_current_end date;
  v_next_start date;
  v_next_end date;
  v_created integer := 0;
  v_reminders integer := 0;
  v_reminder record;
begin
  if auth.uid() is not null and not public.current_user_is_admin() then
    raise exception 'Only administrators can prepare membership renewals';
  end if;

  select * into v_settings from public.membership_settings where id = true;
  select financial_year_start, financial_year_end
  into v_current_start, v_current_end
  from public.membership_financial_year_bounds(p_as_of);
  v_next_start := case when p_as_of >= v_current_end + 1 - v_settings.renewal_invoice_lead_days then v_current_end + 1 else v_current_start end;
  v_next_end := (v_next_start + interval '1 year - 1 day')::date;

  if v_next_start >= v_settings.renewal_automation_start_date and p_as_of >= v_next_start - v_settings.renewal_invoice_lead_days then
    insert into public.membership_financial_periods(
      membership_id,
      financial_year_start,
      financial_year_end,
      standard_fee,
      membership_fee_amount,
      scholarship_contribution_amount,
      amount_due,
      fee_disposition,
      due_date,
      grace_expires_at,
      financially_cleared_at
    )
    select
      membership.id,
      v_next_start,
      v_next_end,
      class.annual_fee,
      class.annual_fee,
      case
        when (coalesce(preference.scholarship_contribution_enabled, false) and coalesce(preference.scholarship_recurring, false))
          then greatest(coalesce(preference.scholarship_contribution_amount, 0), 0)
        else 0
      end,
      class.annual_fee + case
        when (coalesce(preference.scholarship_contribution_enabled, false) and coalesce(preference.scholarship_recurring, false))
          then greatest(coalesce(preference.scholarship_contribution_amount, 0), 0)
        else 0
      end,
      case
        when class.is_fee_exempt
          and not (
            (coalesce(preference.scholarship_contribution_enabled, false) and coalesce(preference.scholarship_recurring, false))
            and greatest(coalesce(preference.scholarship_contribution_amount, 0), 0) > 0
          )
          then 'fee_exempt'
        else 'invoice_required'
      end,
      v_next_start,
      (v_next_start::timestamp at time zone 'Australia/Melbourne') + v_settings.non_payment_grace_days * interval '1 day',
      case
        when class.is_fee_exempt
          and not (
            (coalesce(preference.scholarship_contribution_enabled, false) and coalesce(preference.scholarship_recurring, false))
            and greatest(coalesce(preference.scholarship_contribution_amount, 0), 0) > 0
          )
          then now()
        else null
      end
    from public.club_memberships membership
    join public.membership_classes class on class.id = membership.membership_class_id
    left join public.membership_payment_preferences preference
      on preference.user_id = membership.user_id
    where membership.legal_status = 'current'
    on conflict (membership_id, financial_year_start) do nothing;
    get diagnostics v_created = row_count;
  end if;

  return jsonb_build_object('periodsCreated', v_created, 'nextFinancialYearStart', v_next_start);
end;
$function$;


create function public.invoke_membership_renewal_worker() returns bigint
language plpgsql security definer set search_path=public,vault,net,pg_temp as $$
declare v_secret text; v_request bigint;
begin
  select decrypted_secret into v_secret from vault.decrypted_secrets where name='notification_push_worker_secret' limit 1;
  if nullif(v_secret,'') is null then return null; end if;
  select net.http_post(url:='https://kcfjnpngnouyvcuvfleu.supabase.co/functions/v1/membership-renewals',
    headers:=jsonb_build_object('Content-Type','application/json','X-Push-Worker-Secret',v_secret),
    body:='{"action":"tick"}'::jsonb,timeout_milliseconds:=120000) into v_request;
  return v_request;
end $$;
revoke all on function public.invoke_membership_renewal_worker() from public,anon,authenticated;
grant execute on function public.invoke_membership_renewal_worker() to service_role;
select cron.schedule('bfc-membership-renewal-worker','*/10 * * * *','select public.invoke_membership_renewal_worker();');


-- Serialize member credit allocations and automatic collection for the same invoice.
create table public.membership_invoice_locks(invoice_id uuid primary key, token uuid not null, expires_at timestamptz not null);
alter table public.membership_invoice_locks enable row level security;
grant all on public.membership_invoice_locks to service_role;
create function public.claim_membership_invoice(p_invoice_id uuid,p_token uuid) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 insert into public.membership_invoice_locks values(p_invoice_id,p_token,now()+interval '5 minutes')
 on conflict(invoice_id) do update set token=excluded.token,expires_at=excluded.expires_at where membership_invoice_locks.expires_at<now();
 return found;
end $$;
revoke all on function public.claim_membership_invoice(uuid,uuid) from public,anon,authenticated;
grant execute on function public.claim_membership_invoice(uuid,uuid) to service_role;
