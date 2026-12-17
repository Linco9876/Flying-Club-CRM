-- Run against the same isolated schema after the manual flight invoice tests.
create table public.flight_types(id uuid primary key, name text, active boolean);
create table public.aircraft_rates(aircraft_id uuid, flight_type_id uuid, charge_type text);
insert into public.flight_types values ('10000000-0000-4000-8000-000000000001','Pre-Paid',true);
insert into public.aircraft_rates values ('10000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','tach');
insert into public.bookings values ('10000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000004');

insert into public.flight_logs(id,aircraft_id,booking_id,start_time,financial_capture_suppressed,is_test_mode,payment_status,calculated_cost)
select ('20000000-0000-4000-8000-00000000000' || n)::uuid,
  case when n=2 then null else '10000000-0000-4000-8000-000000000002'::uuid end,
  case when n=3 then '10000000-0000-4000-8000-000000000003'::uuid end,
  case when n=4 then '2027-01-01 00:00 Australia/Sydney'::timestamptz
       when n=5 then '2026-11-30 23:59 Australia/Sydney'::timestamptz
       else '2026-12-01 00:00 Australia/Sydney'::timestamptz end,
  true,n=6,case when n=7 then 'paid' end,case when n=8 then 100 end
from generate_series(1,9) n;
insert into public.account_transactions values ('20000000-0000-4000-8000-000000000009','verified');

\ir ../../supabase/migrations/20261217051243_flight_invoice_rate_suggestions.sql

do $$
begin
  if (select array_agg(id) from public.flight_logs where invoice_rate_type_id is not null)
     is distinct from array['20000000-0000-4000-8000-000000000001'::uuid] then
    raise exception 'Backfill must select only eligible December flights with prepaid rates.';
  end if;
  if exists (
    select 1 from public.flight_logs where invoice_rate_type_id is not null
      and (not financial_capture_suppressed or payment_status is not null or calculated_cost is not null
           or flight_type_id is not null or xero_invoice_id is not null)
  ) then raise exception 'A suggested rate must not record a charge, payment or approved rate.'; end if;
end $$;
