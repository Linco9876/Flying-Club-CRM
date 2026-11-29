-- Spreadsheet exports can leave a leading apostrophe on a dial string.
with formatted as (
  select id, phone,
         regexp_replace(regexp_replace(btrim(phone), '^''[[:space:]]*\+?', ''),
                        '[^0-9]', '', 'g') as digits
  from public.users
  where nullif(btrim(mobile_phone), '') is null
    and btrim(phone) ~ '^''[[:space:]]*\+?[0-9][0-9().[:space:]-]+$'
), updated as (
  update public.users u
  set mobile_phone = regexp_replace(f.digits, '^61(4[0-9]{8})$', '0\1')
  from formatted f
  where u.id = f.id and u.phone = f.phone
    and nullif(btrim(u.mobile_phone), '') is null
    and f.digits ~ '^(04[0-9]{8}|614[0-9]{8})$'
  returning u.id
)
select count(*) as recovered_mobiles from updated;
