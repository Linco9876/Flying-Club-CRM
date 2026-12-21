-- Record reserved API calls by workload without retaining contacts, invoice IDs or payloads.
create table private.xero_api_usage (
  expires_at timestamptz not null,
  workload text not null,
  calls integer not null check (calls > 0),
  primary key (expires_at, workload)
);

-- Carry existing usage up to the known daily reset. Keep the existing provider pause.
insert into private.xero_api_usage (expires_at, workload, calls)
select case when last_retry_after_seconds >= 3600 and paused_until is not null
            then paused_until else (daily_window_started_on + 1)::timestamptz end,
       'before-budget-release', daily_calls
from public.xero_rate_limit_state
where id is true and daily_calls > 0 and
  case when last_retry_after_seconds >= 3600 and paused_until is not null
       then paused_until else (daily_window_started_on + 1)::timestamptz end > clock_timestamp();

create function public.claim_budgeted_xero_api_slot(
  max_calls_per_minute integer, max_calls_per_day integer, spacing_ms integer,
  is_background boolean, request_workload text
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  now_at timestamptz;
  used_slots integer;
  cap integer := least(greatest(max_calls_per_day, 1), 950);
  -- Preserve the last 200 calls for interactive work and essential settlement.
  allowance integer := case when is_background then greatest(cap - 200, 0) else cap end;
  wait_until timestamptz;
  provider_pause timestamptz;
  slot jsonb;
begin
  if is_background is null or request_workload is null or request_workload !~ '^[a-z0-9:_-]{1,100}$' then
    raise exception 'Invalid Xero workload';
  end if;
  insert into public.xero_rate_limit_state (id) values (true) on conflict (id) do nothing;
  select paused_until into provider_pause from public.xero_rate_limit_state where id is true for update;
  now_at := clock_timestamp();
  if provider_pause > now_at then
    return jsonb_build_object('granted', false, 'waitMs', ceil(extract(epoch from provider_pause - now_at) * 1000),
      'waitUntil', provider_pause, 'reason', 'provider_pause');
  end if;

  delete from private.xero_api_usage where expires_at <= now_at;
  select coalesce(sum(calls), 0) into used_slots from private.xero_api_usage;
  if used_slots >= allowance then
    select min(expires_at) into wait_until from (
      select expires_at, sum(calls) over (order by expires_at) as expired_slots
      from private.xero_api_usage
    ) windows where used_slots - expired_slots < allowance;
    wait_until := coalesce(wait_until, now_at + interval '1 hour');
    return jsonb_build_object('granted', false, 'waitMs', ceil(extract(epoch from wait_until - now_at) * 1000),
      'waitUntil', wait_until, 'reason', case when is_background then 'background_budget' else 'daily_budget' end);
  end if;

  -- Reuse the existing minute pacing and provider circuit breaker under the same lock.
  slot := public.claim_xero_api_slot(max_calls_per_minute, max_calls_per_day, spacing_ms);
  if slot->>'granted' = 'true' then
    insert into private.xero_api_usage as usage (expires_at, workload, calls)
    values (date_trunc('minute', now_at) + interval '24 hours 1 minute', request_workload, 1)
    on conflict (expires_at, workload) do update set calls = usage.calls + 1;
  end if;
  return slot;
end;
$$;

revoke all on function public.claim_budgeted_xero_api_slot(integer, integer, integer, boolean, text)
  from public, anon, authenticated;
grant execute on function public.claim_budgeted_xero_api_slot(integer, integer, integer, boolean, text)
  to service_role;

insert into private.function_permission_manifest
  (signature, function_name, classification, allowed_roles, security_definer, fixed_search_path, rationale, reviewed_at)
values ('public.claim_budgeted_xero_api_slot(max_calls_per_minute integer, max_calls_per_day integer, spacing_ms integer, is_background boolean, request_workload text)',
  'claim_budgeted_xero_api_slot', 'service_worker', array['service_role'], true, true,
  'Reserve Xero API capacity across billing integrations and count calls by workload.', current_date);

-- Concurrent responses can extend a provider pause, never shorten it.
create or replace function public.note_xero_rate_limit(retry_after_seconds integer default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  pause_seconds integer := greatest(coalesce(retry_after_seconds, 300), 30);
  now_at timestamptz := clock_timestamp();
  pause_until timestamptz := now_at + make_interval(secs => pause_seconds);
begin
  insert into public.xero_rate_limit_state (id) values (true) on conflict (id) do nothing;
  update public.xero_rate_limit_state set
    paused_until = pause_until, last_retry_after_seconds = pause_seconds,
    last_rate_limited_at = now_at, updated_at = now_at
  where id is true and (paused_until is null or paused_until < pause_until);
end;
$$;

select private.assert_function_permission_manifest();
