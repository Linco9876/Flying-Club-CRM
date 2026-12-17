-- Apply the earlier date to the club's original fuel levies. Existing flight
-- snapshots and invoices keep their recorded amounts.
with fleet(registration, amount) as (values
  ('24-4851',10), ('24-4852',10), ('24-5167',10), ('24-5420',10),
  ('VH-BIU',15), ('VH-JHS',15), ('VH-VLG',15)
)
update public.aircraft_levies levy
set starts_on = date '2026-12-01'
from public.aircraft aircraft join fleet using (registration)
where levy.aircraft_id = aircraft.id and not coalesce(aircraft.is_archived, false)
  and levy.name = 'Fuel levy' and levy.enabled and levy.basis = 'hour'
  and levy.amount = fleet.amount and levy.starts_on = date '2026-12-07'
  and levy.ends_on = date '9999-12-31'
  and cardinality(levy.flight_type_ids) = 2
  and 2 = (select count(*) from public.flight_types
    where active and name in ('PAYG', 'Pre-Paid') and id = any(levy.flight_type_ids))
  and not exists (
    select 1 from public.aircraft_levies other
    where other.aircraft_id = levy.aircraft_id and other.id <> levy.id
      and other.enabled and other.name = levy.name
      and other.starts_on <= date '2026-12-06' and other.ends_on >= date '2026-12-01'
      and other.flight_type_ids && levy.flight_type_ids
  );
