\set ON_ERROR_STOP on
begin;

create schema private;
create table private.function_permission_manifest (
  signature text primary key,
  function_name text,
  classification text,
  allowed_roles text[],
  security_definer boolean,
  fixed_search_path boolean,
  rationale text,
  reviewed_at date
);
create function private.assert_function_permission_manifest() returns void language plpgsql as $$
begin
  if has_function_privilege('anon', 'public.list_past_visitors(text,integer,integer)', 'execute')
    or not has_function_privilege('authenticated', 'public.list_past_visitors(text,integer,integer)', 'execute')
    or not has_function_privilege('service_role', 'public.list_past_visitors(text,integer,integer)', 'execute') then
    raise exception 'Visitor RPC permissions changed';
  end if;
end;
$$;
create function public.current_user_has_staff_role() returns boolean language sql stable as $$
  select coalesce(current_setting('fixture.staff', true), '') = 'yes';
$$;
create table public.users (id uuid primary key, name text, email text, is_active boolean, portal_access_scope text);
create table public.casual_contacts (
  id uuid primary key, name text, email text, phone text, status text,
  promoted_to_user_id uuid, last_booking_at timestamptz
);
create table public.bookings (casual_contact_id uuid, is_guest_booking boolean, start_time timestamptz);

\ir ../../supabase/migrations/20260819110000_add_past_visitors_directory.sql
\ir ../../supabase/migrations/20261209201643_search_formatted_visitor_phone_numbers.sql

insert into public.casual_contacts (id, name, email, phone, status) values
  ('00000000-0000-0000-0000-000000000001', 'Mobile fixture', 'mobile@example.test', '491570006', 'active'),
  ('00000000-0000-0000-0000-000000000002', 'Extension fixture', null, '+61 (0)491 570 007 ext. 42', 'active'),
  ('00000000-0000-0000-0000-000000000003', 'Landline fixture', null, '(03) 7010 0099', 'active'),
  ('00000000-0000-0000-0000-000000000004', 'Merged fixture', null, '0491570006', 'merged'),
  ('00000000-0000-0000-0000-000000000005', 'Contact without a visit', null, '0491570006', 'active');
insert into public.bookings
select id, true, now() from public.casual_contacts where name <> 'Contact without a visit';

set local role authenticated;
do $$
begin
  if exists(select 1 from public.list_past_visitors('0491 570 006')) then
    raise exception 'The phone search exposed visitors without a staff role';
  end if;
end;
$$;

set local fixture.staff = 'yes';
do $$
begin
  if (select array_agg(name) from public.list_past_visitors('0491 570 006')) is distinct from array['Mobile fixture'] then
    raise exception 'Pasted display number failed to find exactly the saved visitor';
  end if;
  if (select name from public.list_past_visitors('+61 491 570 006')) is distinct from 'Mobile fixture' then
    raise exception 'Country code did not match a number missing its leading zero';
  end if;
  if (select name from public.list_past_visitors('0491 570 007 ext 42')) is distinct from 'Extension fixture' then
    raise exception 'The search failed to match a formatted number with an extension';
  end if;
  if (select name from public.list_past_visitors('370100099')) is distinct from 'Landline fixture' then
    raise exception 'The search failed to match a landline in another saved format';
  end if;
  if (select count(*) from public.list_past_visitors('0491')) <> 2 then
    raise exception 'Partial phone search failed to find both eligible mobile numbers';
  end if;
  if (select name from public.list_past_visitors('mobile@example.test')) is distinct from 'Mobile fixture' then
    raise exception 'Email search stopped working';
  end if;
  if (select name from public.list_past_visitors('fixture', 1, 1)) is distinct from 'Landline fixture' then
    raise exception 'Name search or pagination changed';
  end if;
end;
$$;
reset role;
rollback;
