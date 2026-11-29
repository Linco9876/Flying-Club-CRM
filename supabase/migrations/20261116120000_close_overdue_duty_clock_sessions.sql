-- Clock sessions end after 12 elapsed hours, independently of booking fallback.
-- No client-supplied clock; only the database scheduler can execute this worker.
create or replace function private.close_overdue_duty_clock_sessions()
returns integer
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_period record;
  v_count integer := 0;
begin
  for v_period in
    select id, actual_start from public.duty_periods
    where status = 'active'
      and coalesce(entry_source, 'manual') in ('manual', 'mobile')
      and actual_start <= now() - interval '12 hours'
    for update skip locked
  loop
    begin
      update public.duty_periods
      set actual_end = v_period.actual_start + interval '12 hours',
          status = 'completed',
          auto_closed_at_limit = true,
          completed_at = now(),
          updated_at = now()
      where id = v_period.id and status = 'active';
      v_count := v_count + 1;
    exception when others then
      -- One damaged record must not prevent other instructors being closed.
      raise warning 'Duty auto-close failed for %: %', v_period.id, sqlerrm;
    end;
  end loop;
  return v_count;
end;
$$;
revoke all on function private.close_overdue_duty_clock_sessions() from public, anon, authenticated, service_role;

-- Idempotent installation; a delayed run catches up every overdue session.
select cron.schedule(
  'close-overdue-duty-clock-sessions',
  '* * * * *',
  'select private.close_overdue_duty_clock_sessions()'
);

-- Catch up missed clock-outs now, preserving original values in operations audit.
select private.close_overdue_duty_clock_sessions();

