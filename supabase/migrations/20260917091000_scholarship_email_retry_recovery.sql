-- A worker that dies on its final attempt must leave a retryable admin-visible failure.
create or replace function public.claim_scholarship_emails()
returns setof public.scholarship_email_deliveries language plpgsql security definer set search_path=public,pg_temp as $$
begin
  update public.scholarship_email_deliveries set status='failed',last_error='Email delivery did not finish. Retry from Scholarship administration.'
    where status in ('pending','processing') and attempts>=8 and next_attempt_at<=now();
  return query
    with due as (select id from public.scholarship_email_deliveries where (status='pending' or (status='processing' and next_attempt_at<now())) and next_attempt_at<=now() and attempts<8 order by created_at for update skip locked limit 10)
    update public.scholarship_email_deliveries e set status='processing',attempts=e.attempts+1,next_attempt_at=now()+interval '5 minutes' from due where e.id=due.id returning e.*;
end;
$$;
revoke all on function public.claim_scholarship_emails() from public,anon,authenticated;
grant execute on function public.claim_scholarship_emails() to service_role;
select private.assert_function_permission_manifest();
