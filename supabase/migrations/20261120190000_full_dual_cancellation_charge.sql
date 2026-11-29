-- Use the full expected dual charge for instructional bookings. Historical
-- cancellation calculations remain unchanged.
do $$
declare definition text;
begin
  select pg_get_functiondef('private.calculate_booking_cancellation_fee(public.bookings,public.booking_cancellation_reasons,timestamptz)'::regprocedure) into definition;
  if position('rate.dual_rate-rate.solo_rate' in definition)=0 then
    raise exception 'Cancellation calculation changed; inspect before updating';
  end if;
  definition:=replace(definition,'rate.dual_rate-rate.solo_rate','rate.dual_rate');
  definition:=replace(definition,'Instructor component (dual minus solo)','Full dual flight charge');
  definition:=replace(definition,'Solo aircraft hire','Solo aircraft hire charge');
  definition:=replace(definition,
    'base:=unit_rate*case when rate.charge_type=''flat'' then 1 else hours end;',
    'base:=unit_rate*case when rate.charge_type=''flat'' then 1 else hours end;
    if rate.charge_type<>''free'' then
      base:=base+coalesce(rate.flat_surcharge,0)+case when extract(isodow from b.start_time at time zone ''Australia/Sydney'') in (6,7) then coalesce(rate.weekend_surcharge,0) else 0 end;
    end if;');
  execute definition;
end $$;
