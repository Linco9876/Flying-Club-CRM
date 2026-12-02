-- Wix segment membership follows legal club membership, independently of marketing consent.
create table public.wix_member_contacts (
  user_id uuid primary key references public.users(id) on delete cascade,
  contact_id uuid not null unique,
  created_at timestamptz not null default now()
);
alter table public.wix_member_contacts enable row level security;
revoke all on public.wix_member_contacts from public, anon, authenticated;
grant all on public.wix_member_contacts to service_role;

create table public.wix_membership_sync_state (
  id boolean primary key default true check (id),
  lease_token uuid,
  lease_until timestamptz,
  last_started_at timestamptz,
  last_succeeded_at timestamptz,
  last_error text,
  last_result jsonb
);
insert into public.wix_membership_sync_state(id) values(true);
alter table public.wix_membership_sync_state enable row level security;
revoke all on public.wix_membership_sync_state from public, anon, authenticated;
grant all on public.wix_membership_sync_state to service_role;

create function public.claim_wix_membership_sync(p_token uuid) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  update public.wix_membership_sync_state
  set lease_token=p_token, lease_until=now()+interval '10 minutes', last_started_at=now()
  where id and (lease_until is null or lease_until < now());
  return found;
end $$;
revoke all on function public.claim_wix_membership_sync(uuid) from public,anon,authenticated;
grant execute on function public.claim_wix_membership_sync(uuid) to service_role;

create function public.wix_current_members(p_offset integer default 0) returns table(user_id uuid, name text, email text)
language sql stable security definer set search_path=public,pg_temp as $$
  select distinct u.id,u.name,lower(trim(u.email))
  from public.club_memberships m join public.users u on u.id=m.user_id
  where m.legal_status='current' and m.commenced_at<=now() and m.ended_at is null
  order by u.id limit 1000 offset p_offset;
$$;
revoke all on function public.wix_current_members(integer) from public,anon,authenticated;
grant execute on function public.wix_current_members(integer) to service_role;

create function public.wix_current_member_count() returns bigint
language sql stable security definer set search_path=public,pg_temp as $$
  select count(distinct user_id) from public.club_memberships
  where legal_status='current' and commenced_at<=now() and ended_at is null;
$$;
revoke all on function public.wix_current_member_count() from public,anon,authenticated;
grant execute on function public.wix_current_member_count() to service_role;

create function public.invoke_wix_membership_sync() returns bigint
language plpgsql security definer set search_path=public,vault,net,pg_temp as $$
declare v_secret text; v_request bigint;
begin
  select decrypted_secret into v_secret from vault.decrypted_secrets
    where name='notification_push_worker_secret' limit 1;
  if nullif(v_secret,'') is null then return null; end if;
  select net.http_post(
    url:='https://kcfjnpngnouyvcuvfleu.supabase.co/functions/v1/wix-membership-sync',
    headers:=jsonb_build_object('Content-Type','application/json','X-Push-Worker-Secret',v_secret),
    body:='{}'::jsonb,timeout_milliseconds:=120000) into v_request;
  return v_request;
end $$;
revoke all on function public.invoke_wix_membership_sync() from public,anon,authenticated;
grant execute on function public.invoke_wix_membership_sync() to service_role;
-- Enabled after the verified mappings and credentials have been installed.

-- Register the worker permissions when replaying the schema on a new database.
insert into private.function_permission_manifest (
  signature, function_name, classification, allowed_roles, security_definer, fixed_search_path, rationale, reviewed_at
) values
  ('public.claim_wix_membership_sync(p_token uuid)', 'claim_wix_membership_sync', 'service_worker',
    array['service_role']::text[], true, true, 'Claims the verified Wix sync worker lease.', date '2026-12-03'),
  ('public.wix_current_members(p_offset integer)', 'wix_current_members', 'service_worker',
    array['service_role']::text[], true, true, 'Lists current club members for the existing Wix service worker.', date '2026-12-03'),
  ('public.wix_current_member_count()', 'wix_current_member_count', 'service_worker',
    array['service_role']::text[], true, true, 'Counts current club members for the existing Wix service worker.', date '2026-12-03'),
  ('public.invoke_wix_membership_sync()', 'invoke_wix_membership_sync', 'service_worker',
    array['service_role']::text[], true, true, 'Invokes the existing Wix service worker with server-side authentication.', date '2026-12-03')
on conflict (signature) do nothing;

select private.assert_function_permission_manifest();
