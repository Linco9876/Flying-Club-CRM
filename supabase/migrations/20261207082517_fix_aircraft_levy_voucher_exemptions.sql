-- Levy creation is audited by the existing aircraft_levies trigger.
alter table public.admin_audit_log
  drop constraint admin_audit_log_action_check,
  add constraint admin_audit_log_action_check check (
    action in ('UPDATE', 'DELETE') or (action = 'INSERT' and table_name = 'aircraft_levies')
  );

-- Voucher products have no flight_type_id. Use the flight type name and the
-- booking voucher link, which the flight log already checks.
create or replace function private.validate_aircraft_levy() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if exists(select 1 from flight_types ft where ft.id=any(new.flight_type_ids) and ft.name ~* '[[:<:]](tif|trial|voucher)[[:>:]]') then raise exception 'Trial flights and vouchers are excluded from aircraft levies.'; end if;
 if new.aircraft_id='00000000-0000-4000-8000-000000000001' then raise exception 'Aircraft levies apply to fleet aircraft only.'; end if;
 if exists(
   select 1 from unnest(new.flight_type_ids) as selected(flight_type_id)
   where not exists(select 1 from flight_types ft where ft.id=selected.flight_type_id and ft.active)
 ) then raise exception 'Choose active payment types.'; end if;
 return new;
end $$;

create or replace function private.snapshot_aircraft_levies() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare rate aircraft_rates; day date; quoted numeric:=new.aircraft_levy_amount;
begin
 if tg_op='UPDATE' then
   -- An administrative price change must never silently reprice an existing flight.
   if old.aircraft_levy_amount>0 and (new.aircraft_id is distinct from old.aircraft_id or new.flight_type_id is distinct from old.flight_type_id or new.start_time is distinct from old.start_time or new.flight_duration is distinct from old.flight_duration) then
     raise exception 'This flight has a saved levy. Resolve any billing and re-log the flight to change its aircraft, payment type, date or hours.';
   end if;
   new.aircraft_levy_snapshot:=old.aircraft_levy_snapshot; new.aircraft_levy_amount:=old.aircraft_levy_amount; return new;
 end if;
 new.aircraft_levy_snapshot:='[]'; new.aircraft_levy_amount:=0;
 if new.financial_capture_suppressed or coalesce(new.flight_duration,0)<=0 then return new; end if;
 if exists(select 1 from bookings where id=new.booking_id and trial_flight_voucher_id is not null) then return new; end if;
 if exists(select 1 from flight_types ft where ft.id=new.flight_type_id and ft.name ~* '[[:<:]](tif|trial|voucher)[[:>:]]') then return new; end if;
 select * into rate from aircraft_rates where aircraft_id=new.aircraft_id and flight_type_id=new.flight_type_id;
 if not found or rate.charge_type in ('free','not_used') then return new; end if;
 day:=(new.start_time at time zone 'Australia/Sydney')::date;
 select coalesce(jsonb_agg(to_jsonb(l)),'[]'), round(coalesce(sum(l.amount * case when l.basis='hour' then new.flight_duration else 1 end),0),2)
 into new.aircraft_levy_snapshot,new.aircraft_levy_amount from aircraft_levies l
 where l.aircraft_id=new.aircraft_id and l.enabled and day between l.starts_on and l.ends_on and new.flight_type_id=any(l.flight_type_ids);
 if quoted is distinct from new.aircraft_levy_amount then raise exception 'Aircraft levies have changed. Reload the flight log and review the price before saving.'; end if;
 return new;
end $$;

-- Itemise the fuel levy in the rates configured on 7 December. Convert only
-- when the entire reviewed set still matches. Preserve later admin changes.
-- The fuel levy starts on 7 December in Bendigo. Backdated flights before that
-- date use the base hire rate without the new fuel levy.
with plan(registration, payg_solo, payg_dual, prepaid_solo, prepaid_dual, levy) as (
  values
    ('24-4851', 205, 385, 205, 370, 10),
    ('24-4852', 275, 385, 260, 370, 10),
    ('24-5167', 275, 385, 260, 370, 10),
    ('24-5420', 275, 385, 260, 370, 10),
    ('VH-BIU', 345, 500, 325, 485, 15),
    ('VH-JHS', 345, 500, 325, 485, 15),
    ('VH-VLG', 425, 565, 395, 535, 15)
), candidate_rates as (
  select a.id as aircraft_id, f.id as flight_type_id, r.id as rate_id,
         p.levy, expected.solo_rate, expected.dual_rate
  from plan p
  join public.aircraft a on a.registration = p.registration and not coalesce(a.is_archived, false)
  cross join lateral (
    values ('PAYG', p.payg_solo, p.payg_dual), ('Pre-Paid', p.prepaid_solo, p.prepaid_dual)
  ) as expected(flight_type, solo_rate, dual_rate)
  join public.flight_types f on f.name = expected.flight_type and f.active
  join public.aircraft_rates r on r.aircraft_id = a.id and r.flight_type_id = f.id
  where r.charge_type = 'tach'
    and r.flat_surcharge = 0 and r.weekend_surcharge = 0
    and r.solo_rate = expected.solo_rate and r.dual_rate = expected.dual_rate
    and not exists (
      select 1 from public.aircraft_levies l
      where l.aircraft_id = a.id and l.enabled and l.ends_on >= date '2026-12-07'
        and f.id = any(l.flight_type_ids)
    )
  for update of a, r
), adjusted as (
  update public.aircraft_rates r
  set solo_rate = c.solo_rate - c.levy,
      dual_rate = c.dual_rate - c.levy,
      updated_at = now()
  from candidate_rates c
  where r.id = c.rate_id
    and (select count(*) = 14 and count(distinct aircraft_id) = 7 and count(distinct flight_type_id) = 2
         from candidate_rates)
  returning c.aircraft_id, c.flight_type_id, c.levy
)
insert into public.aircraft_levies
  (aircraft_id, name, reason, amount, basis, starts_on, ends_on, flight_type_ids)
select aircraft_id, 'Fuel levy', 'Covers increased fuel costs on club aircraft hire.',
       levy, 'hour', date '2026-12-07', date '9999-12-31',
       array_agg(flight_type_id order by flight_type_id)
from adjusted
group by aircraft_id, levy;
