-- Match the number shown in the picker even when the stored punctuation or
-- Australian dialling prefix differs. Retain the staff gate and grants.
create or replace function public.list_past_visitors(
  p_query text default '',
  p_limit integer default 200,
  p_offset integer default 0
)
returns table (
  id uuid,
  name text,
  email text,
  phone text,
  status text,
  promoted_to_user_id uuid,
  booking_count bigint,
  guest_booking_count bigint,
  first_booking_at timestamptz,
  last_booking_at timestamptz,
  promoted_user_name text,
  promoted_user_email text,
  promoted_user_is_active boolean,
  promoted_user_access_scope text
)
language sql
security definer
stable
set search_path = public, pg_temp
as $$
  with search as (
    select btrim(coalesce(p_query, '')) as term,
           '[[:space:]]*(;ext=|ext[.]?[[:space:]]*|x[[:space:]]*)[0-9]{1,10}$' as extension_pattern,
           '^(?:(?:0011|00)?61(?:0)?|0)?([23478][0-9]{8})$' as australian_pattern
  )
  select
    contact.id,
    contact.name,
    contact.email,
    contact.phone,
    contact.status,
    contact.promoted_to_user_id,
    coalesce(visit.booking_count, 0)::bigint,
    coalesce(visit.guest_booking_count, 0)::bigint,
    visit.first_booking_at,
    greatest(contact.last_booking_at, visit.last_booking_at) as last_booking_at,
    portal_user.name as promoted_user_name,
    portal_user.email as promoted_user_email,
    portal_user.is_active as promoted_user_is_active,
    portal_user.portal_access_scope as promoted_user_access_scope
  from public.casual_contacts contact
  left join lateral (
    select
      count(*)::bigint as booking_count,
      count(*) filter (where coalesce(booking.is_guest_booking, false))::bigint as guest_booking_count,
      min(booking.start_time) as first_booking_at,
      max(booking.start_time) as last_booking_at
    from public.bookings booking
    where booking.casual_contact_id = contact.id
  ) visit on true
  left join public.users portal_user on portal_user.id = contact.promoted_to_user_id
  cross join search
  cross join lateral (
    select regexp_replace(search.term, search.extension_pattern, '', 'i') as query_number,
           regexp_replace(contact.phone, search.extension_pattern, '', 'i') as contact_number
  ) phones
  cross join lateral (
    select regexp_replace(phones.query_number, '[^0-9]', '', 'g') as query_digits,
           regexp_replace(phones.contact_number, '[^0-9]', '', 'g') as contact_digits
  ) digits
  where public.current_user_has_staff_role()
    and contact.status <> 'merged'
    and coalesce(visit.booking_count, 0) > 0
    and (
      search.term = ''
      or contact.name ilike '%' || search.term || '%'
      or contact.email ilike '%' || search.term || '%'
      or coalesce(contact.phone, '') ilike '%' || search.term || '%'
      or coalesce(portal_user.name, '') ilike '%' || search.term || '%'
      or coalesce(portal_user.email, '') ilike '%' || search.term || '%'
      or (
        phones.query_number ~ '^\+?[0-9().[:space:]–—-]+$'
        and length(digits.query_digits) >= 3
        and (
          strpos(digits.contact_digits, digits.query_digits) > 0
          or strpos(
            regexp_replace(digits.contact_digits, search.australian_pattern, '0\1'),
            regexp_replace(digits.query_digits, search.australian_pattern, '0\1')
          ) > 0
        )
      )
    )
  order by
    greatest(contact.last_booking_at, visit.last_booking_at) desc nulls last,
    contact.name,
    contact.id
  limit least(greatest(coalesce(p_limit, 200), 1), 250)
  offset greatest(coalesce(p_offset, 0), 0)
$$;

select private.assert_function_permission_manifest();
