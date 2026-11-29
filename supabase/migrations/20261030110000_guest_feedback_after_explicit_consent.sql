-- Explicit consent added after logging should also schedule a feedback request.
-- This runs only for new consent/email changes, never as a historical backfill.
CREATE OR REPLACE FUNCTION private.queue_guest_review_request(p_flight_log_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare
  v_booking public.bookings%rowtype;
  v_flight public.flight_logs%rowtype;
  v_email text;
  v_name text;
  v_delay integer;
  v_enabled boolean;
  v_review_url text;
  v_scheduled_for timestamptz;
  v_delivery_id uuid;
begin
  select * into v_flight from public.flight_logs where id=p_flight_log_id;
  if not found then return; end if;
  if v_flight.booking_id is null then return; end if;

  select * into v_booking from public.bookings where id = v_flight.booking_id;
  if not found then return; end if;
  select
    coalesce(settings.guest_review_requests_enabled, false),
    coalesce(settings.guest_review_delay_minutes, 120),
    nullif(btrim(coalesce(settings.google_review_url, '')), '')
  into v_enabled, v_delay, v_review_url
  from public.organisation_settings settings
  order by settings.updated_at desc nulls last, settings.id
  limit 1;

  v_email := lower(nullif(btrim(coalesce(v_booking.guest_email, '')), ''));
  v_name := nullif(btrim(coalesce(v_booking.guest_name, '')), '');
  if not coalesce(v_enabled, false)
    or v_review_url is null
    or not coalesce(v_booking.is_guest_booking, false)
    or not coalesce(v_booking.guest_review_consent, false)
    or v_booking.guest_review_consent_at is null
    or v_email is null
    or v_booking.deleted_at is not null
    or v_booking.status in ('cancelled', 'no-show')
    or v_booking.end_time < clock_timestamp() - interval '7 days'
    or exists (select 1 from public.guest_review_email_suppressions suppression where suppression.email = v_email)
  then
    return;
  end if;

  -- Never send twice to the same recipient for this flight, including when
  -- consent is withdrawn/re-granted. Cancelled attempts remain in the audit.
  if exists(select 1 from public.guest_booking_email_deliveries
    where booking_id=v_booking.id and delivery_kind='guest_review_request'
      and lower(recipient_email)=v_email and status in ('pending','retry','processing','sent'))
  then return; end if;

  v_scheduled_for := greatest(clock_timestamp(), v_booking.end_time) + make_interval(mins => greatest(0, least(v_delay, 10080)));
  insert into public.guest_booking_email_deliveries(
    booking_id, flight_log_id, delivery_kind, recipient_email, recipient_name,
    booking_start_time, booking_end_time, scheduled_for, next_attempt_at,
    dedupe_key, source
  ) values (
    v_booking.id, v_flight.id, 'guest_review_request', v_email, v_name,
    v_booking.start_time, v_booking.end_time, v_scheduled_for, v_scheduled_for,
    concat('guest-review:', v_booking.id, ':', v_email, ':', v_booking.guest_review_consent_at), 'flight_log_post_flight_review'
  )
  on conflict (dedupe_key) do nothing
  returning id into v_delivery_id;

  if v_delivery_id is not null and v_scheduled_for <= clock_timestamp() then
    perform public.invoke_guest_booking_email_worker(v_delivery_id);
  end if;
  return;
end;
$function$;
revoke all on function private.queue_guest_review_request(uuid) from public,anon,authenticated,service_role;

create or replace function private.queue_guest_review_request_after_flight_log()
returns trigger language plpgsql security definer set search_path=public,private,pg_temp
as $function$
begin
  perform private.queue_guest_review_request(new.id);
  return new;
end;
$function$;

create or replace function private.queue_guest_review_after_consent()
returns trigger language plpgsql security definer set search_path=public,private,pg_temp
as $function$
declare v_log_id uuid;
begin
  for v_log_id in select id from public.flight_logs where booking_id=new.id loop
    perform private.queue_guest_review_request(v_log_id);
  end loop;
  return new;
end;
$function$;
revoke all on function private.queue_guest_review_after_consent() from public,anon,authenticated,service_role;
create trigger queue_guest_review_after_consent_trigger
after update of guest_review_consent,guest_email on public.bookings
for each row when (new.guest_review_consent and
  (not coalesce(old.guest_review_consent,false) or old.guest_email is distinct from new.guest_email))
execute function private.queue_guest_review_after_consent();

