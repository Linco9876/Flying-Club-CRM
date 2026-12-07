\set ON_ERROR_STOP on
begin;

create schema private;
create function public.current_user_is_admin() returns boolean
  language sql stable as $$
  select current_setting('voucher_test.admin', true) = 'true'
    and current_setting('voucher_test.aal', true) = 'aal2';
$$;
create table public.trial_flight_voucher_products (
  id integer primary key,
  price numeric not null,
  description text not null default '',
  stripe_price_id text, stripe_test_price_id text, stripe_live_price_id text
);
insert into public.trial_flight_voucher_products values (1, 240, '', 'legacy', 'test', 'live');

\ir ../../supabase/migrations/20261207093836_trial_voucher_shop_admin_content.sql

set local role anon;
do $$
begin
  if (select count(*) from public.trial_voucher_shop_settings) <> 1 then
    raise exception 'Anonymous customers must be able to read the voucher page copy';
  end if;
  if has_column_privilege('anon', 'public.trial_voucher_shop_settings', 'content', 'update') then
    raise exception 'Anonymous users must not have write access';
  end if;
end;
$$;
reset role;

set local role authenticated;
set local voucher_test.admin = 'false';
set local voucher_test.aal = 'aal2';
do $$
begin
  update public.trial_voucher_shop_settings set content = '{"headline":"Non-admin attempt"}';
  if found then raise exception 'A non-admin edited the public content'; end if;
end;
$$;
set local voucher_test.admin = 'true';
set local voucher_test.aal = 'aal1';
do $$
begin
  update public.trial_voucher_shop_settings set content = '{"headline":"No MFA"}';
  if found then raise exception 'A session without admin MFA edited the public content'; end if;
end;
$$;
set local voucher_test.aal = 'aal2';
update public.trial_voucher_shop_settings set content = '{"headline":"Try your first flight"}', revision = 2 where revision = 1;
do $$
begin
  update public.trial_voucher_shop_settings set content = '{"headline":"Stale attempt"}', revision = 2 where revision = 1;
  if found then raise exception 'A stale edit replaced the public content'; end if;
  if (select content->>'headline' from public.trial_voucher_shop_settings)
      is distinct from 'Try your first flight' then
    raise exception 'Admin with MFA could not edit the public content';
  end if;
end;
$$;
reset role;

update public.trial_flight_voucher_products set description = 'Archer flight details' where id = 1;
do $$
begin
  if (select stripe_live_price_id from public.trial_flight_voucher_products where id = 1)
      is distinct from 'live' then
    raise exception 'Editing flight details must preserve the checkout link';
  end if;
end;
$$;
update public.trial_flight_voucher_products set price = 250 where id = 1;
do $$
begin
  if exists (select 1 from public.trial_flight_voucher_products
             where stripe_price_id is not null or stripe_test_price_id is not null or stripe_live_price_id is not null) then
    raise exception 'Changing the voucher price left a checkout price for the old amount';
  end if;
end;
$$;
rollback;
