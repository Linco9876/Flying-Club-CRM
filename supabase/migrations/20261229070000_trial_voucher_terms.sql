-- Gift certificates expire at the end of their third anniversary in Bendigo.
-- Adding the interval to the local date handles leap years and DST.
create or replace function private.trial_voucher_expiry(issued timestamptz)
returns timestamptz language sql stable strict set search_path = '' as $$
  select (((issued at time zone 'Australia/Melbourne')::date + interval '3 years 1 day')
    at time zone 'Australia/Melbourne') - interval '1 millisecond'
$$;

create or replace function private.trial_voucher_slot_minutes(flight_minutes integer)
returns integer language sql immutable strict set search_path = '' as $$
  select case flight_minutes when 20 then 45 when 40 then 75 when 60 then 90 else flight_minutes + 30 end
$$;

-- Keep longer terms already promised. Do not restart the clock on claim,
-- resending email, a second payment notification or releasing a booking.
update public.trial_flight_vouchers v
set expires_at = greatest(v.expires_at, private.trial_voucher_expiry(greatest(
  coalesce(v.paid_at, v.created_at), case when v.send_to_recipient then v.recipient_delivery_at end
)))
where v.status in ('issued','redeemed','booked')
  and (v.expires_at is null or v.expires_at < private.trial_voucher_expiry(greatest(
    coalesce(v.paid_at, v.created_at), case when v.send_to_recipient then v.recipient_delivery_at end
  )));

create or replace function private.apply_trial_voucher_terms()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status in ('issued','redeemed','booked') then
    if tg_op = 'INSERT' or old.status = 'draft' then
      new.expires_at := private.trial_voucher_expiry(greatest(statement_timestamp(),
        case when new.send_to_recipient then new.recipient_delivery_at end));
    elsif old.status in ('expired','cancelled') then
      raise exception 'This voucher is no longer valid.' using errcode = '23514';
    else
      new.expires_at := old.expires_at;
      if new.expires_at < statement_timestamp() and old.status <> 'booked'
          and (new.status is distinct from old.status or new.redeemed_by_user_id is distinct from old.redeemed_by_user_id) then
        raise exception 'This voucher has expired.' using errcode = '23514';
      end if;
    end if;
  elsif new.status = 'draft' then
    if tg_op = 'UPDATE' and old.status <> 'draft' then
      raise exception 'An issued voucher cannot become a draft.' using errcode = '23514';
    end if;
    new.expires_at := null;
  end if;
  return new;
end $$;

create trigger apply_trial_voucher_terms before insert or update of status, expires_at, redeemed_by_user_id
  on public.trial_flight_vouchers for each row execute function private.apply_trial_voucher_terms();

-- Keep the existing booking RPC, roster, staff access, tenant guards and conflict
-- checks. Fail deployment if an expected definition has changed under us.
do $migration$
declare
  target regprocedure;
  src text;
  replacement text;
  needle text;
begin
  foreach target in array array[
    'public.book_trial_flight_voucher_slot(uuid,uuid,uuid,uuid,timestamptz,timestamptz,text)'::regprocedure,
    'public.prevent_trial_voucher_booking_overlap()'::regprocedure
  ] loop
    src := pg_get_functiondef(target);
    if position('v_product.duration_minutes + 30' in src) = 0 then
      raise exception 'Unexpected voucher duration check in %', target;
    end if;
    src := replace(src, 'v_product.duration_minutes + 30', 'private.trial_voucher_slot_minutes(v_product.duration_minutes)');
    src := replace(src, 'Voucher booking duration must match the voucher flight time plus 30 minutes',
      'Use the full booking time shown on the voucher, including briefing.');
    if target = 'public.prevent_trial_voucher_booking_overlap()'::regprocedure then
      -- Serialize guest bookings against expiry and competing bookings.
      needle := 'WHERE id = NEW.trial_flight_voucher_id;';
      replacement := $guard$WHERE id = NEW.trial_flight_voucher_id FOR UPDATE;
  IF FOUND AND (
    v_voucher.status NOT IN ('issued','redeemed','booked')
    OR v_voucher.payment_status IN ('pending','failed','refunded')
    OR (v_voucher.booked_booking_id IS NOT NULL AND v_voucher.booked_booking_id IS DISTINCT FROM NEW.id)
    OR ((v_voucher.expires_at IS NULL OR v_voucher.expires_at < statement_timestamp())
      AND NOT (v_voucher.status = 'booked' AND v_voucher.booked_booking_id IS NOT DISTINCT FROM NEW.id))
  ) THEN
    RAISE EXCEPTION 'This voucher is expired or unavailable for booking.' USING ERRCODE = '23514';
  END IF;$guard$;
    else
      needle := 'IF v_voucher.status <> ''redeemed''';
      replacement := needle || ' OR v_voucher.expires_at IS NULL OR v_voucher.expires_at < statement_timestamp()';
    end if;
    if position(needle in src) = 0 then raise exception 'Unexpected voucher lock in %', target; end if;
    execute replace(src, needle, replacement);
  end loop;

  -- Unused vouchers are not flights. Never create a sale or redemption from
  -- expiry, or let test vouchers enter either version of the Xero queue.
  target := 'public.queue_xero_voucher_sync_from_voucher()'::regprocedure;
  src := pg_get_functiondef(target);
  needle := 'IF NEW.payment_status = ''paid'' THEN';
  if position(needle in src) = 0 then raise exception 'Unexpected voucher sale queue'; end if;
  execute replace(src, needle, 'IF NEW.status <> ''expired'' AND NOT NEW.is_test_mode AND NEW.payment_status = ''paid'' THEN');

  target := 'public.queue_xero_voucher_sync_from_flight_log()'::regprocedure;
  src := pg_get_functiondef(target);
  needle := 'WHERE b.id = NEW.booking_id';
  if position(needle in src) = 0 then raise exception 'Unexpected voucher flight queue'; end if;
  execute replace(src, needle, needle || ' AND NOT v.is_test_mode AND v.status <> ''expired''');
end $migration$;

-- A linked voucher (redeemed) has only been claimed. A confirmed booking or
-- flight represents actual use. Never delete financial records or issue refunds.
create or replace function private.expire_trial_vouchers()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  expired_count integer;
begin
  with due as (
    select v.id, (v.payment_status = 'paid' and not v.is_test_mode and (v.payment_amount is null or v.payment_amount > 0)) as review
    from public.trial_flight_vouchers v
    where v.status in ('issued','redeemed')
      and v.expires_at < statement_timestamp() and v.booked_booking_id is null
      and v.xero_redemption_journal_id is null
      and not exists (
        select from public.bookings b where b.trial_flight_voucher_id = v.id and (
          (b.deleted_at is null and b.status <> 'cancelled') or b.flight_logged
          or exists (select from public.flight_logs fl where fl.booking_id = b.id)
        )
      )
    order by v.expires_at, v.id limit 500 for update of v skip locked
  )
  update public.trial_flight_vouchers v
    set status = 'expired', updated_at = statement_timestamp(),
        xero_sync_status = case when due.review then 'needs_review' else v.xero_sync_status end,
        xero_sync_error = case when due.review then
          'Expired unused voucher. Check the original receipt, remaining liability and GST with the bookkeeper before releasing funds.'
          else v.xero_sync_error end
    from due where due.id = v.id;
  get diagnostics expired_count = row_count;
  return expired_count;
end $$;

revoke all on function private.trial_voucher_expiry(timestamptz), private.trial_voucher_slot_minutes(integer),
  private.apply_trial_voucher_terms(), private.expire_trial_vouchers() from public, anon, authenticated, service_role;

create index if not exists trial_vouchers_pending_expiry on public.trial_flight_vouchers(expires_at)
  where status in ('issued','redeemed') and booked_booking_id is null;

select cron.schedule('bfc-expire-trial-vouchers','*/5 * * * *','select private.expire_trial_vouchers()');

-- Only replace the former default sentence, keeping the club's own instructions.
update public.trial_flight_voucher_products
  set booking_instructions = replace(booking_instructions,
    'The booking system allows the flight duration plus 30 minutes for briefing, paperwork and aircraft changeover.',
    'The total time includes your briefing and paperwork.')
  where booking_instructions like '%The booking system allows the flight duration plus 30 minutes for briefing, paperwork and aircraft changeover.%';
