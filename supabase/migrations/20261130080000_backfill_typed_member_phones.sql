-- Fill the typed contact fields without replacing confirmed numbers.
-- Keep the original column for older clients and records that need review.
with contacts as materialized (
  select u.id, u.phone, u.mobile_phone, u.home_phone, u.work_phone,
         array(
           select regexp_replace(regexp_replace(n, '[^0-9]', '', 'g'),
                                 '^(001161|0061|61)0?([23478][0-9]{8})$', '0\2')
           from unnest(array[u.phone, u.mobile_phone, u.home_phone, u.work_phone]) as n
         ) as digits
  from public.users u
  where nullif(btrim(u.phone), '') is not null
    and btrim(u.phone) ~ '^[+0-9().[:space:]-]+$'
), candidates as materialized (
  select *,
    case
      when digits[1] ~ '^04[0-9]{8}$' and nullif(btrim(mobile_phone), '') is null then 'mobile'
      when digits[1] ~ '^04[0-9]{8}$' then 'alternate'
      when nullif(btrim(home_phone), '') is null
        and (digits[1] ~ '^0[2378][0-9]{8}$'
          or (digits[1] ~ '^[2-9][0-9]{7}$' and btrim(phone) !~ '^\+')) then 'home'
    end as destination
  from contacts
  where not coalesce(digits[1] = any(digits[2:4]), false)
), updated_users as (
  update public.users u
  set mobile_phone = case when c.destination = 'mobile' then btrim(c.phone) else u.mobile_phone end,
      home_phone = case when c.destination = 'home' then btrim(c.phone) else u.home_phone end
  from candidates c
  where u.id = c.id and u.phone = c.phone
    and ((c.destination = 'mobile' and nullif(btrim(u.mobile_phone), '') is null)
      or (c.destination = 'home' and nullif(btrim(u.home_phone), '') is null))
  returning c.destination
), updated_students as (
  update public.students s
  set alternate_phone = btrim(c.phone)
  from candidates c
  where s.id = c.id and c.destination = 'alternate'
    and nullif(btrim(s.alternate_phone), '') is null
  returning s.id
)
select count(*) filter (where destination = 'mobile') as mobile_numbers,
       count(*) filter (where destination = 'home') as home_numbers,
       (select count(*) from updated_students) as alternate_numbers
from updated_users;
