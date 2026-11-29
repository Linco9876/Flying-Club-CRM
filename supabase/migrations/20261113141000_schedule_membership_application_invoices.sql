create function public.invoke_membership_application_worker() returns bigint
language plpgsql security definer set search_path=public,vault,net,pg_temp as $$
declare secret text; request bigint;
begin
 if not exists(select 1 from membership_settings where id=true and application_invoicing_enabled) or not exists(select 1 from membership_application_billing where status in ('queued','processing','invoiced') and next_attempt_at<=now()) then return null; end if;
 select decrypted_secret into secret from vault.decrypted_secrets where name='notification_push_worker_secret' limit 1;
 if nullif(secret,'') is null then return null; end if;
 select net.http_post(url:='https://kcfjnpngnouyvcuvfleu.supabase.co/functions/v1/membership-application-worker',headers:=jsonb_build_object('Content-Type','application/json','X-Push-Worker-Secret',secret),body:='{}'::jsonb,timeout_milliseconds:=120000) into request;
 return request;
end $$;
revoke all on function public.invoke_membership_application_worker() from public,anon,authenticated;
grant execute on function public.invoke_membership_application_worker() to service_role;
select cron.schedule('bfc-membership-application-invoices','*/5 * * * *','select public.invoke_membership_application_worker();');
create function public.kick_membership_application_worker() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$ begin perform public.invoke_membership_application_worker(); return new; end $$;
revoke all on function public.kick_membership_application_worker() from public,anon,authenticated;
create trigger kick_membership_application_worker after insert on public.membership_application_billing for each row execute function public.kick_membership_application_worker();
