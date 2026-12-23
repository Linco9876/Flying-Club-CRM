create schema vault;
create schema cron;
create schema net;
create table vault.decrypted_secrets (name text, decrypted_secret text);
insert into vault.decrypted_secrets values ('notification_push_worker_secret','fixture');
create table public.xero_connection_settings(id boolean, disconnected_at timestamptz, tenant_id text, expected_tenant_id text);
insert into public.xero_connection_settings values (true, null, 'test', 'test');
create table public.financial_operation_controls(id boolean, billing_actions_enabled boolean);
insert into public.financial_operation_controls values(true,true);
create table public.xero_webhook_events (tenant_id text,signature_valid boolean,status text,event_type text);
create function cron.schedule(text,text,text) returns integer language sql as $$ select 1 $$;
create function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds integer) returns bigint language sql as $$
select case when body->>'sweep'='true' then 1::bigint else 2::bigint end
$$;
\ir ../../supabase/migrations/20261224070000_saved_xero_balances.sql

do $$
begin
 if has_table_privilege('authenticated','public.xero_balance_snapshots','select')
 or has_table_privilege('anon','public.xero_balance_snapshots','insert')
 or has_function_privilege('authenticated','private.invoke_xero_balance_worker()','execute')
 then raise exception 'A client can read or write the balance worker'; end if;
 insert into public.xero_balance_snapshots values('test','one','2026-12-23',1200,0,0,0);
 insert into public.xero_balance_snapshots values('test','one','2026-12-22',0,0,0,0)
 on conflict(tenant_id,contact_id) do update set overpayment_cents=excluded.overpayment_cents,checked_at=excluded.checked_at;
 if (select overpayment_cents from public.xero_balance_snapshots) <> 1200 then raise exception 'Old read changed a newer value'; end if;
 insert into public.xero_balance_snapshots values('second','one','2026-12-22',800,0,0,0);
 if (select count(*) from public.xero_balance_snapshots) <> 2 then raise exception 'Tenants were merged'; end if;
 if private.invoke_xero_balance_worker() is not null then raise exception 'Provider pause ignored'; end if;
 update public.xero_rate_limit_state set paused_until = null;
 if private.invoke_xero_balance_worker() is not null then raise exception 'Budget reserve ignored'; end if;
 delete from private.xero_api_usage;
 update public.xero_connection_settings set expected_tenant_id = 'wrong';
 if private.invoke_xero_balance_worker() is not null then raise exception 'Wrong tenant scheduled'; end if;
 update public.xero_connection_settings set expected_tenant_id = 'test';
 if private.invoke_xero_balance_worker() is distinct from 1 then raise exception 'Missing first sweep'; end if;
 if private.invoke_xero_balance_worker() is not null then raise exception 'Concurrent runs'; end if;
 update public.xero_balance_sync_state set last_sweep=now(),retry_after=null;
 if private.invoke_xero_balance_worker() is not null then raise exception 'Repeated sweep'; end if;
 insert into public.xero_webhook_events values ('test',false,'pending','OVERPAYMENT');
 if private.invoke_xero_balance_worker() is not null then raise exception 'Unsigned receipt processed'; end if;
 update public.xero_webhook_events set signature_valid=true;
 if private.invoke_xero_balance_worker() is distinct from 2 then raise exception 'Missing webhook refresh'; end if;
 update public.xero_webhook_events set status='processed';
 update public.xero_balance_sync_state set retry_after=null;
 insert into public.xero_balance_requests values ('test','one',now());
 if private.invoke_xero_balance_worker() is distinct from 2 then raise exception 'Missing allocation refresh'; end if;
 delete from public.xero_balance_requests;
 update public.xero_balance_sync_state set last_sweep=now()-interval '25 hours',retry_after=null;
 if private.invoke_xero_balance_worker() is distinct from 1 then raise exception 'Missing recovery sweep'; end if;
end;
$$;
