-- Product settings already use admin-only writes and ordered UUID arrays.
-- A checkout buys one final product. Issued vouchers and bookings stay intact.
alter table public.trial_flight_voucher_products
  add column upgrade_product_ids uuid[] not null default '{}',
  add constraint trial_voucher_upgrade_excludes_self
    check (not (id = any(upgrade_product_ids)) and array_position(upgrade_product_ids, null) is null);

-- Seed the existing Tecnam and Archer choices once. Future products and
-- cross-aircraft offers are opt-in. Prices remain on the target product.
with offers as (
  select base.id, array_agg(target.id order by target.duration_minutes, target.price, target.id) as ids
  from public.trial_flight_voucher_products base
  join public.trial_flight_voucher_products target
    on target.name = base.name
    and target.aircraft_ids @> base.aircraft_ids
    and target.aircraft_ids <@ base.aircraft_ids
    and target.duration_minutes > base.duration_minutes
    and target.duration_minutes in (40, 60)
    and target.price > base.price
    and target.is_active
  where base.is_active and base.price > 0 and cardinality(base.aircraft_ids) > 0
    and base.name in ('Tecnam Trial Instructional Flight', 'PA-28 Archer Trial Instructional Flight')
    and base.duration_minutes in (20, 40)
  group by base.id
)
update public.trial_flight_voucher_products p
set upgrade_product_ids = offers.ids
from offers where p.id = offers.id;
