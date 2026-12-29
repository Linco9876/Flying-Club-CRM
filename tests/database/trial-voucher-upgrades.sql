-- Existing products get same-aircraft options once. The editor can also link
-- a higher-priced aircraft separately. No historical voucher is reissued.
alter table trial_flight_voucher_products add name text, add price numeric(12,2);
create temporary table upgrade_cases as
select gen_random_uuid() as id, minutes, price, active, fleet
from (values (20,180,true,1),(40,250,true,1),(60,300,true,1),(60,300,false,1),
             (60,200,true,2),(60,150,true,1)) as example(minutes,price,active,fleet);
insert into trial_flight_voucher_products(id,aircraft_ids,duration_minutes,price,is_active,name)
select id, array[('00000000-0000-0000-0000-00000000000'||fleet)::uuid], minutes, price, active, 'Tecnam Trial Instructional Flight'
from upgrade_cases;
