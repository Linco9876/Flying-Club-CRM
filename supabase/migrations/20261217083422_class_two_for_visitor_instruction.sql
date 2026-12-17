-- Staff identify visitor instruction explicitly. The visitor's account status
-- alone does not determine whether an instructor may use a CASA Class 2.
alter table public.bookings
  drop constraint bookings_booking_purpose_check,
  drop constraint bookings_guest_formal_record_check;

alter table public.bookings
  add constraint bookings_booking_purpose_check check (
    booking_purpose in ('standard', 'trial_flight', 'casual_flight', 'visitor_instruction',
      'external_flight_review', 'external_flight_test')
  ),
  add constraint bookings_guest_formal_record_check check (
    not coalesce(is_guest_booking, false)
    or booking_purpose in ('trial_flight', 'casual_flight', 'visitor_instruction')
  );

create or replace function private.casa_class2_booking_operation(b public.bookings)
returns text
language sql stable set search_path=public,private as $$
  select case when b.instructor_id is null then 'casa_private_class2' else 'casa_dual_class2' end
  from public.aircraft a
  where a.id=b.aircraft_id
    and b.booking_kind='flight'
    and b.trial_flight_voucher_id is null
    and upper(btrim(case when a.id='00000000-0000-4000-8000-000000000001'::uuid
      then b.private_aircraft_registration else a.registration end)) ~ '^VH[- ]'
    and (
      (coalesce(b.booking_purpose,'standard')='standard'
        and not coalesce(b.is_guest_booking,false)
        and b.student_id is not null)
      or (
        b.booking_purpose='visitor_instruction'
        and b.instructor_id is not null
        -- Visitor instruction uses a fleet aircraft. The staff member confirms
        -- domestic dual instruction with no passengers through the booking form.
        and a.id<>'00000000-0000-4000-8000-000000000001'::uuid
        and (coalesce(b.is_guest_booking,false) or b.student_id is not null)
      )
    )
    and (
      b.instructor_id is null
      or (b.instructor_id is distinct from b.student_id
        and (nullif(a.max_weight,0) is null or (a.max_weight>0 and a.max_weight<8618)))
    );
$$;

create or replace function private.resolve_booking_casual_contact()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_contact public.casual_contacts%rowtype;
  v_created boolean := false;
  v_matched boolean := false;
begin
  if not coalesce(new.is_guest_booking, false) then
    return new;
  end if;

  new.guest_name := nullif(btrim(coalesce(new.guest_name, '')), '');
  new.guest_email := lower(nullif(btrim(coalesce(new.guest_email, '')), ''));
  new.guest_phone := nullif(btrim(coalesce(new.guest_phone, '')), '');
  new.booking_purpose := case
    when new.trial_flight_voucher_id is not null then 'trial_flight'
    when new.booking_purpose in ('trial_flight', 'casual_flight', 'visitor_instruction') then new.booking_purpose
    else 'casual_flight'
  end;

  if new.guest_name is null then
    raise exception 'Guest name is required';
  end if;

  if new.casual_contact_id is not null then
    select * into v_contact
    from public.casual_contacts
    where id = new.casual_contact_id
    for update;
    v_matched := found;
    if not v_matched or v_contact.status = 'merged' then
      raise exception 'The selected casual contact is no longer available';
    end if;
  elsif new.guest_email is not null then
    select * into v_contact
    from public.casual_contacts contact
    where lower(contact.email) = new.guest_email
      and lower(btrim(contact.name)) = lower(new.guest_name)
      and contact.status <> 'merged'
    order by (contact.status = 'active') desc, contact.last_booking_at desc nulls last, contact.created_at desc
    limit 1
    for update;
    v_matched := found;
  elsif new.guest_phone is not null then
    -- Email-less visitors are matched only when both name and normalised phone
    -- agree. Name alone is deliberately insufficient to merge identities.
    select * into v_contact
    from public.casual_contacts contact
    where contact.email is null
      and lower(btrim(contact.name)) = lower(new.guest_name)
      and regexp_replace(coalesce(contact.phone, ''), '[^0-9]+', '', 'g') =
          regexp_replace(new.guest_phone, '[^0-9]+', '', 'g')
      and contact.status <> 'merged'
    order by (contact.status = 'active') desc, contact.last_booking_at desc nulls last, contact.created_at desc
    limit 1
    for update;
    v_matched := found;
  end if;

  if v_matched and v_contact.promoted_to_user_id is not null then
    raise exception using
      message = 'This person already has a portal profile. Create a member booking instead.',
      hint = v_contact.promoted_to_user_id::text;
  end if;

  if not v_matched then
    insert into public.casual_contacts(name, email, phone, created_by, last_booking_at)
    values (new.guest_name, new.guest_email, new.guest_phone, auth.uid(), new.start_time)
    returning * into v_contact;
    v_created := true;
  end if;

  if v_contact.promoted_to_user_id is not null then
    raise exception using
      message = 'This casual contact has already been promoted. Create a member booking instead.',
      hint = v_contact.promoted_to_user_id::text;
  end if;

  new.casual_contact_id := v_contact.id;

  update public.casual_contacts
  set name = new.guest_name,
      email = coalesce(new.guest_email, email),
      phone = coalesce(new.guest_phone, phone),
      last_booking_at = greatest(coalesce(last_booking_at, new.start_time), new.start_time),
      updated_at = now()
  where id = v_contact.id;

  insert into public.casual_contact_events(casual_contact_id, event_type, booking_id, actor_id, details)
  values (
    v_contact.id,
    case when v_created then 'created' else 'booking_linked' end,
    new.id,
    auth.uid(),
    jsonb_build_object(
      'bookingPurpose', new.booking_purpose,
      'emailProvided', new.guest_email is not null
    )
  );

  return new;
end;
$$;

revoke all on function private.resolve_booking_casual_contact()
  from public, anon, authenticated, service_role;
