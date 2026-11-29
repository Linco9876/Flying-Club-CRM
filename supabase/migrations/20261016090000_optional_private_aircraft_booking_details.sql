-- Aircraft identity may be deferred until logging. validate_private_aircraft_log continues to require both fields.
create or replace function public.validate_private_aircraft_booking()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.aircraft_id = '00000000-0000-4000-8000-000000000001'::uuid then
    if tg_op = 'INSERT' or old.aircraft_id is distinct from new.aircraft_id then
      if not (select private_booking_enabled from public.aircraft where id = new.aircraft_id) then
        raise exception 'Private aircraft bookings are disabled in Settings.';
      end if;
    end if;
    new.private_aircraft_type := nullif(btrim(new.private_aircraft_type), '');
    new.private_aircraft_registration := nullif(upper(regexp_replace(new.private_aircraft_registration, '\s+', '', 'g')), '');
    if new.instructor_id is null then
      raise exception 'Private aircraft instruction requires an instructor.';
    end if;
    if length(new.private_aircraft_type) > 100 or length(new.private_aircraft_registration) > 30 then
      raise exception 'Aircraft type must be at most 100 characters and registration at most 30 characters.';
    end if;
    if new.trial_flight_voucher_id is not null then
      raise exception 'Private aircraft instruction cannot use a club-aircraft trial flight voucher.';
    end if;
    new.booking_kind := 'flight';
  else
    new.private_aircraft_type := null;
    new.private_aircraft_registration := null;
  end if;
  return new;
end;
$$;
