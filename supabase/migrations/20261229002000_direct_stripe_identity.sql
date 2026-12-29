-- The production Stripe account and endpoint IDs are independently checked
-- before provisioning. No Stripe credentials are stored or returned here.
create or replace function public.direct_stripe_identity()
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog
as $$
  select jsonb_build_object(
    'accountId', config->>'accountId', 'endpointId', config->>'endpointId',
    'name', config->>'name', 'url', config->>'url',
    'country', config->>'country', 'currency', config->>'currency'
  )
  from (
    select decrypted_secret::jsonb as config
    from vault.decrypted_secrets where name = 'bfc_direct_stripe_identity_v1'
    limit 1
  ) as identity_record;
$$;
revoke all on function public.direct_stripe_identity() from public, anon, authenticated;
grant execute on function public.direct_stripe_identity() to service_role;

insert into private.function_permission_manifest (
  signature, function_name, classification, allowed_roles, security_definer, fixed_search_path, rationale, reviewed_at
) values (
  'public.direct_stripe_identity()', 'direct_stripe_identity', 'service_worker',
  array['service_role']::text[], true, true, 'Reads only the expected Stripe club and webhook identity for the verification worker.', date '2026-12-29'
) on conflict (signature) do nothing;

select private.assert_function_permission_manifest();
