create schema private;
create table private.function_permission_manifest (
  signature text primary key, function_name text, classification text,
  allowed_roles text[], security_definer boolean, fixed_search_path boolean,
  rationale text, reviewed_at date
);
create function private.assert_function_permission_manifest() returns void language plpgsql as $$ begin return; end $$;

-- Minimal fixture for the existing shared minute pacer and provider pause row.
create table public.xero_rate_limit_state (
  id boolean primary key, daily_calls integer not null default 0, daily_window_started_on date not null default current_date,
  paused_until timestamptz, last_retry_after_seconds integer, last_rate_limited_at timestamptz,
  updated_at timestamptz not null default now()
);
create function public.claim_xero_api_slot(max_calls_per_minute integer, max_calls_per_day integer, spacing_ms integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if max_calls_per_minute = 1 then
    return jsonb_build_object('granted', false, 'waitMs', 1300);
  end if;
  update public.xero_rate_limit_state set daily_calls = daily_calls + 1 where id is true;
  return jsonb_build_object('granted', true, 'waitMs', 0);
end;
$$;
create function public.note_xero_rate_limit(retry_after_seconds integer default null)
returns void language plpgsql security definer set search_path = '' as $$ begin return; end $$;
insert into public.xero_rate_limit_state (id, daily_calls, paused_until, last_retry_after_seconds)
values (true, 997, clock_timestamp() + interval '16 hours', 60000);

\ir ../../supabase/migrations/20261221063752_budget_xero_api_requests.sql

do $$
declare
  grant_result jsonb;
  initial_pause timestamptz;
begin
  if has_function_privilege('authenticated', 'public.claim_budgeted_xero_api_slot(integer,integer,integer,boolean,text)', 'execute')
     or not has_function_privilege('service_role', 'public.claim_budgeted_xero_api_slot(integer,integer,integer,boolean,text)', 'execute') then
    raise exception 'Xero budget must be callable only by the service role';
  end if;
  select paused_until into initial_pause from public.xero_rate_limit_state;
  if not exists (select 1 from private.xero_api_usage where calls = 997 and expires_at = initial_pause) then
    raise exception 'Usage during an active Xero limit must expire with the provider reset';
  end if;
  perform public.note_xero_rate_limit(60);
  if (select paused_until from public.xero_rate_limit_state) is distinct from initial_pause then
    raise exception 'A shorter rate-limit response must never replace a longer provider pause';
  end if;
  grant_result := public.claim_budgeted_xero_api_slot(40, 4500, 1300, false, 'invoice');
  if grant_result->>'reason' is distinct from 'provider_pause' then
    raise exception 'Interactive invoice calls must respect the Xero pause';
  end if;
  update public.xero_rate_limit_state set paused_until = clock_timestamp() - interval '1 second';
  update private.xero_api_usage set expires_at = clock_timestamp() - interval '1 second';

  grant_result := public.claim_budgeted_xero_api_slot(1, 4500, 1300, true, 'flight-status-worker:get:invoices');
  if grant_result->>'granted' is distinct from 'false' or exists (select 1 from private.xero_api_usage) then
    raise exception 'Expired buckets should be cleaned and denied pacing slots should never count';
  end if;
  insert into private.xero_api_usage (expires_at, workload, calls)
  values (clock_timestamp() + interval '23 hours', 'opening-balance', 749);

  grant_result := public.claim_budgeted_xero_api_slot(40, 4500, 1300, true, 'flight-status-worker:get:invoices');
  if grant_result->>'granted' is distinct from 'true' then raise exception 'Background status refresh should run below its cap'; end if;
  grant_result := public.claim_budgeted_xero_api_slot(40, 4500, 1300, true, 'flight-status-worker:get:invoices');
  if grant_result->>'reason' is distinct from 'background_budget' then raise exception 'Background should preserve invoice capacity'; end if;
  grant_result := public.claim_budgeted_xero_api_slot(40, 4500, 1300, false, 'approve-manual-flight-invoice:post:invoices');
  if grant_result->>'granted' is distinct from 'true' then raise exception 'Interactive invoicing may use its reserved capacity'; end if;

  update private.xero_api_usage set calls = calls + 199 where workload = 'opening-balance';
  grant_result := public.claim_budgeted_xero_api_slot(40, 4500, 1300, false, 'invoice');
  if grant_result->>'reason' is distinct from 'daily_budget' then
    raise exception 'The rolling ceiling must protect the account against a provider-wide pause';
  end if;

  perform public.note_xero_rate_limit(120);
  grant_result := public.claim_budgeted_xero_api_slot(40, 4500, 1300, false, 'invoice');
  if grant_result->>'reason' is distinct from 'provider_pause' then
    raise exception 'A fresh provider pause must supersede the application budget';
  end if;
end;
$$;

\ir xero-saved-balances.sql
