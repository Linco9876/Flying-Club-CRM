// Assemble the real booking and queue definitions on a disposable PostgreSQL
// database without installing the unrelated remainder of the schema baseline.
import { readFileSync } from 'node:fs';
const read = file => readFileSync(file, 'utf8');
const migration = name => read('supabase/migrations/' + name + '.sql');
const baseline = migration('20260714024330_remote_schema_baseline');
const busy = migration('20261202090000_allow_busy_portal_bookings_and_waitlist');
const queueSetup = read('tests/database/scoped-voucher-payments.sql').split('do $$')[0]
  .replace(/^\\set.*$/m, '')
  .replace(/^\\ir.*$/m, () => migration('20261208000100_scope_trial_voucher_checkout'));
console.log(queueSetup);
console.log(read('tests/database/trial-voucher-fixture.sql'));
console.log(baseline.slice(baseline.indexOf('CREATE OR REPLACE FUNCTION "public"."book_trial_flight_voucher_slot"'), baseline.indexOf('ALTER FUNCTION "public"."book_trial_flight_voucher_slot"')));
console.log(busy.slice(busy.indexOf('CREATE OR REPLACE FUNCTION public.prevent_trial_voucher_booking_overlap'), busy.indexOf('CREATE OR REPLACE FUNCTION public.promote_available_resource_waitlist')));
console.log(migration('20261229070000_trial_voucher_terms'));
console.log(migration('20261229071500_trial_voucher_delivery'));
for (const name of ['release_trial_voucher_when_booking_cancelled', 'sync_trial_voucher_booking_link']) {
  const start = baseline.indexOf(`CREATE OR REPLACE FUNCTION "public"."${name}"`);
  console.log(baseline.slice(start, baseline.indexOf(`ALTER FUNCTION "public"."${name}"`, start)));
  console.log(baseline.split('\n').find(line => line.startsWith(`CREATE OR REPLACE TRIGGER "${name}"`)));
}
console.log(read('tests/database/trial-voucher-terms.sql').replace(/rollback;\s*$/, ''));

// Exercise the new guest path with the actual visitor resolver and promotion
// routine. Keep the original terms regression above on the pre-upgrade schema.
console.log(read('tests/database/trial-voucher-visitors.sql'));
const visitors = migration('20261217083422_class_two_for_visitor_instruction');
console.log(visitors.slice(visitors.indexOf('create or replace function private.resolve_booking_casual_contact()')));
const promotion = migration('20261006020000_allow_scholarship_profile_promotion');
console.log(promotion.slice(promotion.indexOf('create or replace function public.promote_casual_contact_history')));
const merge = migration('20261026100000_merge_matching_guest_profiles').split('insert into private.function_permission_manifest')[0];
console.log(merge.slice(merge.indexOf('create or replace function public.merge_guest_history_for_new_profile')));
console.log(migration('20261230090000_guest_voucher_booking'));
console.log(read('tests/database/trial-voucher-guest.sql').replace(/rollback;\s*$/, ''));

// Recreate the product catalogue before applying the one-time offer defaults.
console.log(read('tests/database/trial-voucher-upgrades.sql'));
console.log(migration('20261230110000_trial_voucher_flight_upgrades'));
console.log(`
do $$
declare
  short_id uuid := (select id from upgrade_cases where minutes=20);
  medium_id uuid := (select id from upgrade_cases where minutes=40);
  long_id uuid := (select id from upgrade_cases where price=300 and active);
begin
  assert (select upgrade_product_ids=array[medium_id,long_id] from trial_flight_voucher_products where id=short_id);
  assert (select upgrade_product_ids=array[long_id] from trial_flight_voucher_products where id=medium_id);
  assert (select upgrade_product_ids='{}' from trial_flight_voucher_products where id=long_id);
  begin
    update trial_flight_voucher_products set upgrade_product_ids=array[short_id] where id=short_id;
    raise exception 'A flight cannot upgrade to itself';
  exception when check_violation then null; end;
end $$;
alter table public.trial_flight_vouchers add recipient_name text, add recipient_email text, add stripe_checkout_session_id text;
create function public.current_user_is_admin() returns boolean language sql as $$
  select current_setting('test.admin',true) = 'yes'
$$;`);
console.log(migration('20261231040000_edit_trial_voucher_delivery'));
console.log(read('tests/database/trial-voucher-delivery-edits.sql'));
