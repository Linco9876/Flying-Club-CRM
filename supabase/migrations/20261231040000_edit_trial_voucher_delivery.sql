-- Delivery edits and the email worker compete for the same row. A revision
-- invalidates a worker's previous read without coupling this to Xero updates.
alter table public.trial_flight_vouchers
  add column delivery_revision integer not null default 0;

create or replace function private.guard_trial_voucher_delivery_edit()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if public.current_user_is_admin() is not true then
    raise exception 'Only an admin can edit voucher delivery.' using errcode = '42501';
  end if;

  if (old.checkout_intent = 'gift_certificate' and old.payment_source = 'stripe'
      and old.stripe_checkout_session_id is not null and old.send_to_recipient
      and old.delivered_at is null and old.email_delivery_claimed_at is null
      and old.redeemed_at is null and old.redeemed_by_user_id is null and old.booked_booking_id is null
      and (old.expires_at is null or old.expires_at >= statement_timestamp())
      and ((old.status = 'draft' and old.payment_status = 'pending')
        or (old.status = 'issued' and old.payment_status = 'paid'))) is not true then
    raise exception 'This voucher can no longer be edited. Refresh to check delivery.' using errcode = '23514';
  end if;

  -- Do not allow a delivery edit to double as a payment or status change.
  if (to_jsonb(new) - array['recipient_name','recipient_email','recipient_delivery_at','updated_at'])
    is distinct from (to_jsonb(old) - array['recipient_name','recipient_email','recipient_delivery_at','updated_at']) then
    raise exception 'Save delivery changes separately.' using errcode = '23514';
  end if;

  new.recipient_name := nullif(btrim(new.recipient_name), '');
  new.recipient_email := btrim(new.recipient_email);
  if length(new.recipient_name) > 200 or new.recipient_name ~ '[[:cntrl:]]'
     or new.recipient_email is null or length(new.recipient_email) > 254
     or new.recipient_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then
    raise exception 'Check the recipient name and email address.' using errcode = '23514';
  end if;
  if new.recipient_delivery_at is distinct from old.recipient_delivery_at
    and (not isfinite(new.recipient_delivery_at) or new.recipient_delivery_at <= statement_timestamp()) then
    raise exception 'Choose a future delivery time or clear the schedule.' using errcode = '23514';
  end if;

  if old.payment_status = 'paid' then
    -- A non-null due time lets the regular sender pick up paid gifts, including
    -- immediate sends interrupted by an edit. Never shorten an existing term.
    new.recipient_delivery_at := coalesce(new.recipient_delivery_at, statement_timestamp());
    new.expires_at := greatest(old.expires_at, private.trial_voucher_expiry(new.recipient_delivery_at));
  end if;
  new.delivery_revision := old.delivery_revision + 1;
  new.updated_at := clock_timestamp();
  return new;
end $$;
revoke all on function private.guard_trial_voucher_delivery_edit() from public, anon, authenticated, service_role;

create trigger guard_trial_voucher_delivery_edit
before update of recipient_name, recipient_email, recipient_delivery_at, send_to_recipient, delivery_revision
on public.trial_flight_vouchers for each row execute function private.guard_trial_voucher_delivery_edit();
