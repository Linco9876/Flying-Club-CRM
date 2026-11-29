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
  v_break record;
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
  -- Stop abandoned break timers, including ones attached to earlier auto-closures.
  -- Do not create a confirmed rest record from an assumed finish.
  for v_break in
    select b.id, b.duty_period_id, b.instructor_id,
      greatest(b.started_at + interval '1 microsecond', d.actual_end) as assumed_end
    from public.duty_break_sessions b
    join public.duty_periods d on d.id = b.duty_period_id
    where b.ended_at is null and d.status = 'completed' and d.auto_closed_at_limit
    for update of b skip locked
  loop
    update public.duty_break_sessions set ended_at = v_break.assumed_end where id = v_break.id;
    insert into public.duty_clock_events(duty_period_id, instructor_id, event_type, event_time, metadata)
    values (v_break.duty_period_id, v_break.instructor_id, 'break_end', v_break.assumed_end,
      jsonb_build_object('breakSessionId', v_break.id, 'autoClosed', true,
        'reason', 'Duty automatically closed; actual break finish requires confirmation',
        'confirmedRest', false));
  end loop;
  return v_count;
end;
$$;
revoke all on function private.close_overdue_duty_clock_sessions() from public, anon, authenticated, service_role;


-- Keep the older combined reconciliation worker consistent if used again.
do $$
declare v_definition text;
begin
 select pg_get_functiondef('public.reconcile_automatic_duty_periods(timestamptz)'::regprocedure) into v_definition;
 v_definition := replace(v_definition,
   'and public.maximum_duty_end(d.actual_start) <= p_now',
   'and d.actual_start + interval ''12 hours'' <= p_now');
 v_definition := replace(v_definition,
   'v_max_end := public.maximum_duty_end(v_period.actual_start);',
   'v_max_end := v_period.actual_start + interval ''12 hours'';');
 execute v_definition;
end;
$$;
select private.close_overdue_duty_clock_sessions();

