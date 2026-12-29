-- The person flying may differ from both the buyer and the gift recipient.
-- Keep the claim on the voucher until the booking creates the visitor record.
alter table public.trial_flight_vouchers
  add column booking_guest_name text,
  add column booking_guest_email text,
  add column booking_guest_phone text;

-- Retain old voucher-only identities for staff conversion and audit. Never
-- deactivate a full profile or move a booking that already has flight history.
update public.trial_flight_vouchers v
set booking_guest_name = u.name, booking_guest_email = u.email, booking_guest_phone = u.phone,
    redeemed_by_user_id = null
from public.users u
where u.id = v.redeemed_by_user_id and u.portal_access_scope = 'trial_voucher'
  and v.status = 'redeemed' and v.booked_booking_id is null
  and v.expires_at >= statement_timestamp();

update public.users set is_active = false, updated_at = now()
where portal_access_scope = 'trial_voucher' and is_active is true;

-- Use the same visitor matching as staff. A public submission cannot change
-- an existing visitor's saved details or attach a flight to a promoted student.
do $migration$
declare
  src text := pg_get_functiondef('private.resolve_booking_casual_contact()'::regprocedure);
  needle text;
begin
  needle := 'and lower(btrim(contact.name)) = lower(new.guest_name)';
  if strpos(src, needle) = 0 then raise exception 'Unexpected guest identity lookup'; end if;
  src := replace(src, needle, needle || $filter$
      and (new.trial_flight_voucher_id is null or auth.uid() is not null or contact.promoted_to_user_id is null)$filter$);
  needle := $fields$set name = new.guest_name,
      email = coalesce(new.guest_email, email),
      phone = coalesce(new.guest_phone, phone),$fields$;
  if strpos(src, needle) = 0 then raise exception 'Unexpected guest detail update'; end if;
  src := replace(src, needle, $fields$set name = case when new.trial_flight_voucher_id is not null and auth.uid() is null then name else new.guest_name end,
      email = case when new.trial_flight_voucher_id is not null and auth.uid() is null then email else coalesce(new.guest_email, email) end,
      phone = case when new.trial_flight_voucher_id is not null and auth.uid() is null then phone else coalesce(new.guest_phone, phone) end,$fields$);
  execute src;
end $migration$;

-- A voucher flyer may use a parent's email. A routine sign-in must not
-- claim that visitor, copy their phone number or remove code-based access.
-- Staff can still promote a specific visitor, including a name change.
do $migration$
declare
  src text := pg_get_functiondef('public.merge_guest_history_for_new_profile(uuid,uuid)'::regprocedure);
  needle text := 'if contact.promoted_to_user_id is not null and contact.promoted_to_user_id<>p_user_id then';
begin
  if strpos(src, needle) = 0 then raise exception 'Unexpected visitor merge rule'; end if;
  src := replace(src, needle, $filter$if (p_actor_id is not distinct from p_user_id
          or lower(btrim(contact.name)) is distinct from lower(btrim(target.name)))
        and exists (select 1 from public.bookings b where b.casual_contact_id=contact.id
          and b.is_guest_booking and b.trial_flight_voucher_id is not null) then
      continue;
    end if;
    $filter$ || needle);
  execute src;
end $migration$;

-- Keep the existing service-only RPC. The same overlap trigger as the staff
-- calendar checks the voucher, duration, roster, endorsements and conflicts.
-- It locks both resources and the voucher. Guest resolution and linking
-- happen in this transaction, so a lost slot never leaves an orphan visitor.
create or replace function public.book_trial_flight_voucher_slot(
  p_voucher_id uuid, p_student_id uuid, p_aircraft_id uuid, p_instructor_id uuid,
  p_start_time timestamptz, p_end_time timestamptz, p_notes text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v public.trial_flight_vouchers%rowtype;
  placeholder uuid;
  booked uuid;
  visitor uuid;
begin
  if p_student_id is not null or p_start_time is null or p_start_time <= statement_timestamp()
      or p_end_time is null or p_end_time <= p_start_time or p_aircraft_id is null or p_instructor_id is null then
    raise exception 'Choose a valid guest booking time.' using errcode = '23514';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('trial-voucher-aircraft:' || p_aircraft_id::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('trial-voucher-instructor:' || p_instructor_id::text, 0));
  select * into v from public.trial_flight_vouchers where id = p_voucher_id for update;
  if not found or v.status is distinct from 'redeemed' or v.redeemed_by_user_id is not null
      or v.booked_booking_id is not null or v.expires_at is null or v.expires_at < statement_timestamp()
      or v.payment_status in ('pending','failed','refunded')
      or nullif(btrim(v.booking_guest_name),'') is null or nullif(btrim(v.booking_guest_email),'') is null
      or not exists (select 1 from public.trial_flight_voucher_products where id=v.product_id and is_active) then
    raise exception 'This voucher is not available for booking.' using errcode = '23514';
  end if;
  select id into strict placeholder from public.users where portal_access_scope='guest_placeholder'
    and email='guest-booking-placeholder@membersflight.local' and is_active is false;
  perform pg_advisory_xact_lock(hashtextextended('voucher-guest:' || lower(btrim(v.booking_guest_email)), 0));
  insert into public.bookings(student_id,is_guest_booking,guest_name,guest_email,guest_phone,booking_purpose,
    aircraft_id,instructor_id,start_time,end_time,payment_type,status,has_conflict,notes,trial_flight_voucher_id)
  values (placeholder,true,v.booking_guest_name,v.booking_guest_email,v.booking_guest_phone,'trial_flight',
    p_aircraft_id,p_instructor_id,p_start_time,p_end_time,'Gift Voucher','confirmed',false,p_notes,v.id)
  returning id,casual_contact_id into booked,visitor;
  if visitor is null or not exists (
      select 1 from public.trial_flight_vouchers where id=v.id and status='booked' and booked_booking_id=booked
  ) then raise exception 'The voucher could not be linked to a visitor booking.'; end if;
  return booked;
end $$;
revoke all on function public.book_trial_flight_voucher_slot(uuid,uuid,uuid,uuid,timestamptz,timestamptz,text)
  from public,anon,authenticated;
grant execute on function public.book_trial_flight_voucher_slot(uuid,uuid,uuid,uuid,timestamptz,timestamptz,text) to service_role;

select private.assert_function_permission_manifest();
