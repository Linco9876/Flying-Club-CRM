-- Use the same saved payer statuses for the queue badge and status filter.
create view public.shared_flight_invoice_statuses with (security_invoker = true) as
with payer_statuses as (
  select flight_log_id,
    case
      when credit_review_required or xero_invoice_status in ('VOIDED', 'DELETED') then 'attention'
      when xero_invoice_id is null or xero_invoice_status in ('DRAFT', 'SUBMITTED') then 'awaiting'
      when xero_invoice_status is null or xero_invoice_status not in ('AUTHORISED', 'PAID')
        or amount_due_cents is null or amount_due_cents < 0
        or (xero_invoice_status = 'PAID' and amount_due_cents > 0) then 'attention'
      when amount_due_cents = 0 then 'paid'
      else 'outstanding'
    end as status
  from public.flight_charge_shares
)
select flight_log_id,
  case
    when count(*) <> 2 or bool_or(status = 'attention') then 'attention'
    when bool_or(status = 'awaiting') then 'awaiting'
    when bool_or(status = 'outstanding') then 'outstanding'
    else 'paid'
  end as status
from payer_statuses
group by flight_log_id;

revoke all on public.shared_flight_invoice_statuses from public, anon, authenticated, service_role;
grant select on public.shared_flight_invoice_statuses to service_role;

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
          or r.quote->'replacement'->>'stage' in ('voiding', 'voided', 'issuing') then 'attention'
        when r.status = 'excluded' then 'excluded'
        when r.credit_review_required then 'attention'
        when r.status = 'invoiced' then case
          when r.xero_invoice_status in ('DRAFT', 'SUBMITTED') then 'awaiting'
          when r.xero_invoice_status in ('VOIDED', 'DELETED') or r.xero_amount_due_cents is null then 'attention'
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
    select id, start_time from matches order by start_time, id
    limit 50 offset (p_page * 50)
  )
  select jsonb_build_object(
    'ids', coalesce((select jsonb_agg(id order by start_time, id) from results), '[]'::jsonb),
    'total', (select count(*) from matches)
  );
$$;

select private.assert_function_permission_manifest();
