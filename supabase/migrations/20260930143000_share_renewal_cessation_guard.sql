CREATE OR REPLACE FUNCTION public.process_membership_lifecycle(p_as_of timestamp with time zone DEFAULT now())
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_app record;
  v_period record;
  v_reminder_day integer;
  v_commenced integer := 0;
  v_ceased integer := 0;
  v_reminders integer := 0;
  v_deferred_stale integer := 0;
begin
  -- The function is run by pg_cron/service_role. Admins may also run it manually.
  if auth.uid() is not null and not public.current_user_is_admin() then
    raise exception 'Only administrators can process the membership lifecycle';
  end if;

  for v_app in
    select a.* from public.membership_applications a
    where a.status = 'pending' and a.automatic_commencement_at <= p_as_of
      and a.supports_club_purposes and a.agrees_to_constitution and a.agrees_to_member_guarantee
      and a.agrees_to_code_of_conduct and a.agrees_to_members_manual
      and (a.date_of_birth is null or a.date_of_birth <= (p_as_of::date - interval '18 years')::date
           or (a.guardian_consent and nullif(trim(a.guardian_name), '') is not null))
    for update skip locked
  loop
    perform public.commence_membership_application_internal(v_app.id, 'automatic_30_day', null);
    v_commenced := v_commenced + 1;
  end loop;

  for v_app in select a.* from public.membership_applications a where a.status = 'pending'
  loop
    foreach v_reminder_day in array array[14,21,27]
    loop
      if p_as_of >= v_app.submitted_at + v_reminder_day * interval '1 day'
         and p_as_of < v_app.automatic_commencement_at
         and not exists (select 1 from public.membership_application_reminders r where r.application_id = v_app.id and r.reminder_day = v_reminder_day) then
        insert into public.membership_application_reminders(application_id, reminder_day) values (v_app.id, v_reminder_day);
        insert into public.notifications(user_id, type, title, message, metadata, is_read)
        select u.id, 'membership', 'Membership application needs a decision',
          format('%s membership application reaches automatic commencement in %s day(s).', applicant.name,
            greatest(0, ceil(extract(epoch from (v_app.automatic_commencement_at - p_as_of)) / 86400)::integer)),
          jsonb_build_object('applicationId', v_app.id, 'applicantUserId', v_app.user_id, 'reminderDay', v_reminder_day), false
        from public.users u
        join public.user_roles ur on ur.user_id = u.id and ur.role = 'admin'
        join public.users applicant on applicant.id = v_app.user_id;
        v_reminders := v_reminders + 1;
      end if;
    end loop;
  end loop;

  -- Ensure every current membership has the current financial-year period.
  insert into public.membership_financial_periods(
    membership_id, financial_year_start, financial_year_end, standard_fee, amount_due,
    fee_disposition, due_date, grace_expires_at, financially_cleared_at
  )
  select m.id, fy.financial_year_start, fy.financial_year_end, c.annual_fee, c.annual_fee,
    case when c.is_fee_exempt then 'fee_exempt' else 'invoice_required' end,
    fy.financial_year_start,
    fy.financial_year_start::timestamptz + s.non_payment_grace_days * interval '1 day',
    case when c.is_fee_exempt then p_as_of else null end
  from public.club_memberships m
  join public.membership_classes c on c.id = m.membership_class_id
  cross join public.membership_settings s
  cross join lateral public.membership_financial_year_bounds(p_as_of::date) fy
  where m.legal_status = 'current' and s.id = true
  on conflict (membership_id, financial_year_start) do nothing;

  update public.membership_financial_periods set fee_disposition = 'overdue', updated_at = p_as_of
  where fee_disposition in ('invoice_required', 'invoiced') and due_date < p_as_of::date;

  -- Xero is authoritative for invoice payment. Never automatically cease a member from a
  -- linked invoice when the cached Xero result is missing or stale; an admin can refresh it
  -- and rerun the lifecycle without risking a false cessation.
  select count(*) into v_deferred_stale
  from public.membership_financial_periods p
  join public.club_memberships m on m.id = p.membership_id
  cross join public.membership_settings s
  where s.id = true and m.legal_status = 'current'
    and p.fee_disposition in ('invoiced', 'overdue')
    and p.grace_expires_at <= p_as_of
    and p.xero_invoice_id is not null
    and (p.xero_last_synced_at is null
      or p.xero_last_synced_at < p_as_of - s.xero_status_stale_hours * interval '1 hour');

  for v_period in
    select p.*, m.user_id from public.membership_financial_periods p
    join public.club_memberships m on m.id = p.membership_id
    cross join public.membership_settings s
    where m.legal_status = 'current' and p.fee_disposition in ('invoice_required', 'invoiced', 'overdue')
      and p.grace_expires_at <= p_as_of
      and s.id = true
      and (p.financial_year_start < s.renewal_automation_start_date or (
        s.renewal_automation_enabled
        and p.xero_sync_error is null
        and p.xero_invoice_id is not null
        and p.billing_sync_status not in ('queued','processing','failed','needs_review')
        and coalesce(p.xero_amount_due,0) > coalesce(p.scholarship_contribution_amount,0)+0.005
        and not exists(select 1 from public.xero_invoice_portal_payments pay where pay.xero_invoice_id=p.xero_invoice_id and pay.status in ('pending','needs_review'))
        and not exists(select 1 from public.membership_provider_payments pay where pay.membership_period_id=p.id and pay.status in ('pending','processing'))
        and exists(select 1 from public.membership_renewal_deliveries d where d.period_id=p.id and d.stage='final' and d.channel='email' and d.status='sent' and d.sent_at<=p_as_of-interval '5 days')
      ))
      and (
        p.xero_invoice_id is null
        or (
          p.xero_last_synced_at is not null
          and p.xero_last_synced_at >= p_as_of - s.xero_status_stale_hours * interval '1 hour'
          and coalesce(p.xero_amount_due, p.amount_due) > 0.005
        )
      )
    for update of p skip locked
  loop
    if v_period.financial_year_start >= (select renewal_automation_start_date from public.membership_settings where id) then
      if public.cease_unpaid_renewal(v_period.id) then v_ceased := v_ceased + 1; end if;
      continue;
    end if;
    update public.membership_financial_periods set fee_disposition = 'ceased', updated_at = p_as_of where id = v_period.id;
    update public.club_memberships set legal_status = 'ceased_non_payment', ended_at = p_as_of,
      end_reason = 'Membership fee remained unpaid for 60 days after falling due', updated_at = p_as_of
    where id = v_period.membership_id;
    insert into public.membership_status_events(membership_id, user_id, event_type, details)
    values (v_period.membership_id, v_period.user_id, 'membership_ceased_non_payment',
      jsonb_build_object('periodId', v_period.id, 'dueDate', v_period.due_date, 'graceExpiredAt', v_period.grace_expires_at));
    insert into public.notifications(user_id, type, title, message, metadata, is_read)
    values (v_period.user_id, 'membership', 'BFC membership ceased',
      'Your Bendigo Flying Club membership has ceased because the membership fee remained unpaid for 60 days after it fell due.',
      jsonb_build_object('membershipId', v_period.membership_id, 'periodId', v_period.id), false);
    v_ceased := v_ceased + 1;
  end loop;

  return jsonb_build_object(
    'commenced', v_commenced,
    'ceased', v_ceased,
    'reminders', v_reminders,
    'deferredForStaleXero', v_deferred_stale,
    'processedAt', p_as_of
  );
end;
$function$
;

