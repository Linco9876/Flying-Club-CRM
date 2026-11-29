-- Validate maintenance dates against the club calendar, including Australian mornings and daylight saving.
create or replace function public.complete_maintenance_milestone(
  p_milestone_id uuid,
  p_completed_date date,
  p_completed_tach numeric,
  p_next_due_hours numeric default null,
  p_next_due_date date default null,
  p_notes text default null,
  p_operation_id uuid default gen_random_uuid()
)
returns uuid
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_milestone public.maintenance_milestones%rowtype;
  v_aircraft public.aircraft%rowtype;
  v_completion_id uuid;
  v_effective_next_hours numeric;
  v_effective_next_date date;
begin
  if auth.role() <> 'service_role' and not public.current_user_is_admin() then
    raise exception 'Administrator approval with MFA is required to complete maintenance';
  end if;

  select id into v_completion_id
  from public.maintenance_completions
  where operation_id = p_operation_id;
  if v_completion_id is not null then return v_completion_id; end if;

  select * into v_milestone
  from public.maintenance_milestones
  where id = p_milestone_id
  for update;
  if not found then raise exception 'Maintenance milestone not found'; end if;

  select id into v_completion_id
  from public.maintenance_completions
  where milestone_id = p_milestone_id
    and completed_date = p_completed_date
    and completed_tach = p_completed_tach;
  if v_completion_id is not null then return v_completion_id; end if;

  select * into v_aircraft
  from public.aircraft
  where id = v_milestone.aircraft_id
  for update;

  if v_milestone.is_one_time and v_milestone.status = 'completed' then
    raise exception 'This one-time milestone is already complete';
  end if;
  if p_completed_date is null or p_completed_date > (now() at time zone 'Australia/Melbourne')::date then
    raise exception 'Maintenance completion date must not be in the future';
  end if;
  if v_milestone.last_completed_date is not null
    and p_completed_date < v_milestone.last_completed_date then
    raise exception 'Maintenance completion date precedes the previous completion';
  end if;
  if p_completed_tach is null or p_completed_tach < 0
    or p_completed_tach > coalesce(v_aircraft.total_hours, 0) then
    raise exception 'Maintenance completion tach is outside the aircraft recorded hours';
  end if;
  if v_milestone.last_completed_tach is not null
    and p_completed_tach < v_milestone.last_completed_tach then
    raise exception 'Maintenance completion tach precedes the previous completion';
  end if;

  if not v_milestone.is_one_time then
    v_effective_next_hours := case
      when v_milestone.type in ('hours', 'both')
      then coalesce(p_next_due_hours, p_completed_tach + v_milestone.interval_hours)
      else null
    end;
    v_effective_next_date := case
      when v_milestone.type in ('calendar', 'both')
      then coalesce(
        p_next_due_date,
        (p_completed_date + make_interval(months => v_milestone.interval_months))::date
      )
      else null
    end;

    if v_effective_next_hours is not null and v_effective_next_hours <= p_completed_tach then
      raise exception 'Next due tach must be after the completion tach';
    end if;
    if v_effective_next_date is not null and v_effective_next_date <= p_completed_date then
      raise exception 'Next due date must be after the completion date';
    end if;
  end if;

  insert into public.maintenance_completions(
    milestone_id,
    aircraft_id,
    completed_by,
    completed_at,
    completed_date,
    tach_hours,
    completed_tach,
    next_due_hours,
    next_due_date,
    notes,
    operation_id
  ) values (
    v_milestone.id,
    v_milestone.aircraft_id,
    auth.uid(),
    p_completed_date::timestamptz,
    p_completed_date,
    p_completed_tach,
    p_completed_tach,
    v_effective_next_hours,
    v_effective_next_date,
    nullif(btrim(coalesce(p_notes, '')), ''),
    p_operation_id
  )
  returning id into v_completion_id;

  update public.maintenance_milestones
  set last_completed_date = p_completed_date,
      last_completed_tach = p_completed_tach,
      completed_at = now(),
      completed_by = auth.uid(),
      completion_notes = nullif(btrim(coalesce(p_notes, '')), ''),
      next_due_hours = case when is_one_time then null else v_effective_next_hours end,
      next_due_date = case when is_one_time then null else v_effective_next_date end,
      status = case when is_one_time then 'completed' else 'upcoming' end,
      updated_at = now()
  where id = v_milestone.id;

  update public.aircraft
  set last_maintenance = greatest(coalesce(last_maintenance, p_completed_date), p_completed_date),
      updated_at = now()
  where id = v_milestone.aircraft_id;

  insert into public.maintenance_audit_log(
    aircraft_id, milestone_id, completion_id, action, performed_by, details
  ) values (
    v_milestone.aircraft_id,
    v_milestone.id,
    v_completion_id,
    'maintenance_completed',
    auth.uid(),
    jsonb_build_object(
      'operation_id', p_operation_id,
      'completed_date', p_completed_date,
      'completed_tach', p_completed_tach,
      'next_due_hours', v_effective_next_hours,
      'next_due_date', v_effective_next_date,
      'notes', nullif(btrim(coalesce(p_notes, '')), '')
    )
  );

  return v_completion_id;
end;
$$;
