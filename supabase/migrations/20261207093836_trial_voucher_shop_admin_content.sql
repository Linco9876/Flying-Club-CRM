-- A singleton for content intentionally published on the public voucher page.
create table public.trial_voucher_shop_settings (
  id boolean primary key default true check (id),
  content jsonb not null default '{}'::jsonb check (
    jsonb_typeof(content) = 'object' and octet_length(content::text) <= 65536
  ),
  revision integer not null default 1 check (revision > 0)
);

insert into public.trial_voucher_shop_settings default values;

alter table public.trial_voucher_shop_settings enable row level security;
revoke all on public.trial_voucher_shop_settings from public, anon, authenticated;
grant select on public.trial_voucher_shop_settings to anon, authenticated;
grant update (content, revision) on public.trial_voucher_shop_settings to authenticated;
grant all on public.trial_voucher_shop_settings to service_role;

create policy "Read public voucher shop content"
  on public.trial_voucher_shop_settings for select to anon, authenticated
  using (true);

create policy "Admins edit public voucher shop content"
  on public.trial_voucher_shop_settings for update to authenticated
  using (public.current_user_is_admin()) with check (public.current_user_is_admin());

-- Prices in Stripe are immutable. A new sale price must have a matching checkout price.
create function private.unlink_changed_voucher_checkout_price()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  new.stripe_price_id := null;
  new.stripe_test_price_id := null;
  new.stripe_live_price_id := null;
  return new;
end;
$$;
revoke all on function private.unlink_changed_voucher_checkout_price() from public, anon, authenticated;

create trigger unlink_changed_voucher_checkout_price
  before update of price on public.trial_flight_voucher_products
  for each row when (old.price is distinct from new.price)
  execute function private.unlink_changed_voucher_checkout_price();
