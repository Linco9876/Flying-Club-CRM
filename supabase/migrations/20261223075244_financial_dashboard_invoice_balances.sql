-- Keep the dashboard on the same verified Xero balance as the ground invoice workflow.
alter table public.ground_session_logs
  add column xero_amount_due_cents bigint check (xero_amount_due_cents >= 0);

-- One row per verified invoice. Shared charges have one row for each issued payer invoice.
create view public.financial_dashboard_invoices with (security_invoker = true) as
with connection as (
  select tenant_id from public.xero_connection_settings
  where id is true and disconnected_at is null and expected_tenant_id = tenant_id
), invoice_rows as (
  select 'flight'::text as kind, f.id as record_id, f.student_id as member_id,
    r.xero_invoice_id as invoice_id, r.xero_invoice_number as invoice_number,
    f.start_time as service_at, r.xero_status_checked_at as checked_at,
    coalesce(nullif(case when b.is_guest_booking then b.guest_name end, ''),
      nullif(r.quote->>'contactName', ''), u.name, 'Member') as payer,
    coalesce(nullif(f.private_aircraft_registration, ''), a.registration, 'Flight') as description,
    case when r.quote->>'totalCents' ~ '^[0-9]{1,12}$' then (r.quote->>'totalCents')::bigint end as total_cents,
    r.xero_amount_due_cents::bigint as due_cents, r.xero_invoice_status as xero_status,
    r.credit_review_required or r.status is distinct from 'invoiced' or
      coalesce(r.quote->>'invoiceEdit' is not null, false) or
      coalesce(r.quote->'replacement'->>'stage' in ('voiding','voided','issuing'), false) as needs_attention
  from public.manual_flight_invoice_reviews r
  join public.flight_logs f on f.id = r.flight_log_id
  join connection c on c.tenant_id = f.xero_tenant_id
  left join public.users u on u.id = f.student_id
  left join public.bookings b on b.id = f.booking_id
  left join public.aircraft a on a.id = f.aircraft_id
  where f.xero_origin_verified and f.xero_invoice_id = r.xero_invoice_id
    and f.has_shared_charge is not true and f.is_test_mode is not true and f.stripe_mode is distinct from 'test'
  union all
  select 'ground', g.id, g.student_id, g.xero_invoice_id, g.xero_invoice_number, g.start_time,
    coalesce(g.xero_last_synced_at, g.xero_invoice_synced_at), coalesce(u.name, 'Member'),
    coalesce(nullif(g.description_text, ''), 'Ground session'), round(g.calculated_cost * 100)::bigint,
    coalesce(g.xero_amount_due_cents, case when g.payment_status = 'paid' and g.xero_invoice_status in ('PAID','AUTHORISED') then 0 end),
    g.xero_invoice_status, g.xero_sync_status is distinct from 'synced'
  from public.ground_session_logs g
  join connection c on c.tenant_id = g.xero_tenant_id
  left join public.users u on u.id = g.student_id
  where g.xero_origin_verified and g.xero_invoice_id is not null
  union all
  select 'shared', f.id, s.payer_id, s.xero_invoice_id, s.xero_invoice_number, f.start_time,
    s.xero_status_checked_at, coalesce(u.name, 'Member'),
    coalesce(nullif(f.private_aircraft_registration, ''), a.registration, 'Flight'),
    s.amount_cents::bigint, s.amount_due_cents::bigint, s.xero_invoice_status, s.credit_review_required
  from public.flight_charge_shares s
  join public.flight_logs f on f.id = s.flight_log_id
  join connection c on c.tenant_id = s.xero_tenant_id
  left join public.users u on u.id = s.payer_id
  left join public.aircraft a on a.id = f.aircraft_id
  where f.has_shared_charge and f.is_test_mode is not true and f.stripe_mode is distinct from 'test'
    and s.xero_invoice_id is not null and s.xero_contact_id is not null
)
select kind, record_id, member_id, invoice_id, invoice_number, service_at, checked_at, payer, description,
  total_cents, due_cents, xero_status, (service_at at time zone 'Australia/Melbourne')::date as service_day,
  concat_ws(' ', payer, description, invoice_number) as search_text,
  case
    when needs_attention or xero_status is null or xero_status not in ('PAID', 'AUTHORISED')
      or due_cents < 0 or (xero_status = 'PAID' and due_cents is distinct from 0) then 'attention'
    when due_cents = 0 then 'paid'
    else 'outstanding'
  end as state
from invoice_rows;

revoke all on public.financial_dashboard_invoices from public, anon, authenticated, service_role;
grant select on public.financial_dashboard_invoices to service_role;

-- Keep newest charges visible when older paid flights are linked.
create or replace function public.filter_manual_flight_invoices(
  p_search text, p_status text, p_billing text, p_from date, p_to date, p_page integer
) returns jsonb
language sql stable security invoker set search_path = ''
as $$
  with queue as (
    select f.id, f.start_time,
      case
        when f.has_shared_charge then coalesce(shared.status, 'attention')
        -- Match the precedence of the badges shown on the flight invoice queue.
        when (b.is_guest_booking and nullif(r.quote->>'visitorReference', '') is not null and exists (
          select 1 from public.xero_invoice_portal_payments payment
          where payment.visitor_flight_log_id = f.id and payment.status = 'needs_review'
        )) or r.status in ('issuing', 'correction_required')
          or r.quote->>'invoiceEdit' is not null
          or r.quote->'replacement'->>'stage' in ('voiding', 'voided', 'issuing') then 'attention'
        when r.status = 'excluded' then 'excluded'
        when r.credit_review_required then 'attention'
        when r.status = 'invoiced' then case
          when r.xero_invoice_status in ('DRAFT', 'SUBMITTED') then 'awaiting'
          when r.xero_invoice_status is null or r.xero_invoice_status not in ('PAID','AUTHORISED')
            or r.xero_amount_due_cents is null or r.xero_amount_due_cents < 0
            or (r.xero_invoice_status = 'PAID' and r.xero_amount_due_cents <> 0) then 'attention'
          when r.xero_amount_due_cents = 0 then 'paid'
          else 'outstanding'
        end
        when r.xero_invoice_id is null and (
          f.xero_invoice_id is not null or f.charge_split_status <> 'approved'
          or b.trial_flight_voucher_id is not null or f.stripe_payment_intent_id is not null
          or f.stripe_checkout_session_id is not null or f.xero_payment_id is not null
          or f.payment_status in ('paid', 'free')
        ) then 'attention'
        else 'awaiting'
      end as status,
      coalesce(nullif(r.quote->>'mode', ''),
        regexp_replace(lower(coalesce(nullif(r.quote->>'rateName', ''), ft.name, '')), '[[:space:]_-]', '', 'g')) as billing
    from public.flight_logs f
    left join public.manual_flight_invoice_reviews r on r.flight_log_id = f.id
    left join public.shared_flight_invoice_statuses shared on f.has_shared_charge and shared.flight_log_id = f.id
    left join public.bookings b on b.id = f.booking_id
    left join public.users pilot on pilot.id = f.student_id
    left join public.aircraft a on a.id = f.aircraft_id
    left join public.flight_types ft on ft.active and ft.id = case
      when f.charge_split_status = 'approved' then f.flight_type_id
      else coalesce(f.invoice_rate_type_id, f.flight_type_id)
    end
      and not (b.is_guest_booking is true and (
        nullif(r.quote->>'visitorReference', '') is not null
        or (not coalesce(r.quote->>'alternatePayer' = 'true', false) and r.xero_invoice_id is null and not exists (
          select 1 from public.casual_contacts contact
          where contact.id = b.casual_contact_id and contact.xero_contact_id is not null
        ))
      ) and regexp_replace(lower(ft.name), '[[:space:]_-]', '', 'g') <> 'payg')
    where (f.start_time >= timestamptz '2026-12-01 00:00:00+11' or r.flight_log_id is not null)
      and f.is_test_mode is not true
      and f.stripe_mode is distinct from 'test'
      and (p_from is null or f.start_time >= (p_from::timestamp at time zone 'Australia/Melbourne'))
      and (p_to is null or f.start_time < ((p_to + 1)::timestamp at time zone 'Australia/Melbourne'))
      and (p_search is null or strpos(lower(concat_ws(' ',
        case when b.is_guest_booking then b.guest_name else pilot.name end,
        coalesce(nullif(f.private_aircraft_registration, ''), a.registration),
        r.xero_invoice_number, f.xero_invoice_number, r.quote->>'contactName'
      )), lower(p_search)) > 0)
  ), matches as (
    select id, start_time from queue
    where (p_status is null or status = any(string_to_array(p_status, ',')))
      and (p_billing is null or billing = p_billing)
  ), results as (
    select id, start_time from matches order by start_time desc, id desc
    limit 50 offset (p_page * 50)
  )
  select jsonb_build_object(
    'ids', coalesce((select jsonb_agg(id order by start_time desc, id desc) from results), '[]'::jsonb),
    'total', (select count(*) from matches)
  );
$$;

select private.assert_function_permission_manifest();
