-- Preserve visitor consent in the frontend; coalesce operational schedule emails here.
-- No historic consent is inferred and no historic mail is queued.
CREATE OR REPLACE FUNCTION private.queue_guest_booking_emails()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare
  v_email text := lower(nullif(btrim(coalesce(new.guest_email, '')), ''));
  v_name text := nullif(btrim(coalesce(new.guest_name, '')), '');
  v_active boolean;
  v_local_booking_date date;
  v_local_today date := (clock_timestamp() at time zone 'Australia/Sydney')::date;
  v_reminder_at timestamptz;
  v_confirmation_queued integer := 0;
  v_reminder_queued integer := 0;
  v_should_confirmation boolean := false;
begin
  v_active := coalesce(new.is_guest_booking, false)
    and v_email is not null
    and new.deleted_at is null
    and new.status not in ('cancelled', 'no-show', 'completed')
    and new.start_time > clock_timestamp();

  -- Pending deliveries are snapshots. Cancel them if the booking is no longer
  -- active or the recipient/time has changed; processing workers independently
  -- revalidate immediately before sending.
  update public.guest_booking_email_deliveries delivery
  set status = 'cancelled',
      suppression_reason = case
        when not v_active then 'Booking is no longer eligible for guest email'
        else 'Booking email or start time changed'
      end,
      updated_at = clock_timestamp()
  where delivery.booking_id = new.id
    and delivery.delivery_kind in ('confirmation', 'day_prior_reminder')
    and delivery.status in ('pending', 'retry')
    and (
      not v_active
      or lower(delivery.recipient_email) <> v_email
      or delivery.booking_start_time <> new.start_time
    );

  if not v_active then
    return new;
  end if;

  -- Trial-voucher bookings already send a richer synchronous confirmation.
  -- That sender records its successful delivery in this same table so reminder
  -- suppression still has one authoritative history.
  if new.trial_flight_voucher_id is null then
    if tg_op = 'INSERT' then
      v_should_confirmation := true;
    elsif tg_op = 'UPDATE' then
      v_should_confirmation := not coalesce(old.is_guest_booking, false)
        or lower(nullif(btrim(coalesce(old.guest_email, '')), '')) is distinct from v_email
        or not exists (
          select 1
          from public.guest_booking_email_deliveries sent_confirmation
          where sent_confirmation.booking_id = new.id
            and sent_confirmation.delivery_kind = 'confirmation'
            and sent_confirmation.status = 'sent'
            and lower(sent_confirmation.recipient_email) = v_email
        );
    end if;
  end if;

  if v_should_confirmation then
    insert into public.guest_booking_email_deliveries(
      booking_id,
      delivery_kind,
      recipient_email,
      recipient_name,
      booking_start_time,
      booking_end_time,
      scheduled_for,
      next_attempt_at,
      dedupe_key
    ) values (
      new.id,
      'confirmation',
      v_email,
      v_name,
      new.start_time,
      new.end_time,
      clock_timestamp(),
      clock_timestamp(),
      concat('confirmation:', new.id, ':', v_email, ':', extract(epoch from new.start_time)::bigint)
    )
    on conflict (dedupe_key) do nothing;
    get diagnostics v_confirmation_queued = row_count;
  end if;

  -- Reserve a confirmation row for the tailored trial-voucher sender. The
  -- normal sender marks this exact row sent. If it fails or is interrupted, the
  -- generic worker becomes a safe fallback after two minutes, while a due
  -- reminder waits behind the confirmation row instead of racing it.
  if new.trial_flight_voucher_id is not null then
    insert into public.guest_booking_email_deliveries(
      booking_id,
      delivery_kind,
      recipient_email,
      recipient_name,
      booking_start_time,
      booking_end_time,
      scheduled_for,
      next_attempt_at,
      dedupe_key,
      source
    ) values (
      new.id,
      'confirmation',
      v_email,
      v_name,
      new.start_time,
      new.end_time,
      clock_timestamp(),
      clock_timestamp() + interval '2 minutes',
      concat('confirmation:', new.id, ':', v_email, ':', extract(epoch from new.start_time)::bigint),
      'trial_voucher_confirmation_fallback'
    )
    on conflict (dedupe_key) do nothing;
    get diagnostics v_confirmation_queued = row_count;
  end if;

  v_local_booking_date := (new.start_time at time zone 'Australia/Sydney')::date;
  if v_local_today <= v_local_booking_date - 1 then
    v_reminder_at := private.guest_booking_reminder_scheduled_for(new.start_time);
    insert into public.guest_booking_email_deliveries(
      booking_id,
      delivery_kind,
      recipient_email,
      recipient_name,
      booking_start_time,
      booking_end_time,
      scheduled_for,
      next_attempt_at,
      dedupe_key
    ) values (
      new.id,
      'day_prior_reminder',
      v_email,
      v_name,
      new.start_time,
      new.end_time,
      greatest(v_reminder_at, clock_timestamp()),
      greatest(v_reminder_at, clock_timestamp()),
      concat('day-prior:', new.id, ':', v_email, ':', extract(epoch from new.start_time)::bigint)
    )
    on conflict (dedupe_key) do nothing;
    get diagnostics v_reminder_queued = row_count;
  end if;

  if v_confirmation_queued > 0
    or (v_reminder_queued > 0 and v_reminder_at <= clock_timestamp())
  then
    perform public.invoke_guest_booking_email_worker(null::uuid);
  end if;

  return new;
end;
$function$;

create or replace function private.queue_guest_booking_time_update_email()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $function$
declare
  v_email text := lower(nullif(btrim(coalesce(new.guest_email, '')), ''));
  v_sent public.guest_booking_email_deliveries%rowtype;
  v_previous_start timestamptz;
  v_previous_end timestamptz;
  v_due timestamptz;
begin
  -- The booking row lock serialises edits. Read the last schedule actually sent,
  -- not an intermediate drag. Earlier cancelled snapshots preserve old end times.
  select * into v_sent from public.guest_booking_email_deliveries
  where booking_id=new.id and delivery_kind='confirmation' and status='sent'
    and lower(recipient_email)=v_email
  order by sent_at desc, created_at desc limit 1;

  select previous_booking_start_time, previous_booking_end_time
  into v_previous_start, v_previous_end
  from public.guest_booking_email_deliveries
  where booking_id=new.id and delivery_kind='confirmation'
    and source='booking_time_update' and lower(recipient_email)=v_email
    and created_at > coalesce(v_sent.sent_at, '-infinity'::timestamptz)
  order by created_at, id limit 1;
  v_previous_start := coalesce(v_sent.booking_start_time, v_previous_start, old.start_time);
  v_previous_end := coalesce(v_sent.booking_end_time, v_previous_end, old.end_time);

  update public.guest_booking_email_deliveries
  set status='cancelled', suppression_reason='Superseded by a newer booking date or time',
      updated_at=clock_timestamp()
  where booking_id=new.id and delivery_kind='confirmation' and status in ('pending','retry');

  if not coalesce(new.is_guest_booking,false) or v_email is null
    or new.deleted_at is not null or new.status in ('cancelled','no-show','completed')
    or new.start_time <= clock_timestamp() then return new; end if;

  -- Returning to the schedule already emailed needs no further email.
  if v_sent.id is not null and new.start_time=v_previous_start and new.end_time=v_previous_end then
    return new;
  end if;

  -- Five quiet minutes, shortened for an imminent booking. The scheduled worker
  -- sends the latest snapshot; retries and cancellations retain their audit rows.
  v_due := greatest(clock_timestamp(), least(clock_timestamp()+interval '5 minutes', new.start_time-interval '1 minute'));
  insert into public.guest_booking_email_deliveries(
    booking_id,delivery_kind,recipient_email,recipient_name,booking_start_time,booking_end_time,
    previous_booking_start_time,previous_booking_end_time,scheduled_for,next_attempt_at,dedupe_key,source
  ) values (
    new.id,'confirmation',v_email,nullif(btrim(coalesce(new.guest_name,'')),''),new.start_time,new.end_time,
    v_previous_start,v_previous_end,v_due,v_due,concat('booking-update:',new.id,':',gen_random_uuid()),
    case when v_sent.id is null then 'booking_outbox' else 'booking_time_update' end
  );
  return new;
end;
$function$;

