-- Track the meter for each hour-based deadline. Existing schedules and history default to tach.
alter table public.maintenance_milestones
  add column due_meter text not null default 'tach'
    check (due_meter = 'tach' or (due_meter = 'airswitch' and type in ('hours', 'both'))),
  add column last_completed_airswitch numeric;

alter table public.maintenance_completions
  add column due_meter text not null default 'tach'
    check (due_meter in ('tach', 'airswitch'));

create unique index maintenance_airswitch_completions_business_key
  on public.maintenance_completions(milestone_id, completed_date, hobbs_hours)
  where due_meter = 'airswitch';

-- Security invoker preserves flight-log visibility when called through the staff schedule view.
create function private.aircraft_airswitch_hours(p_aircraft_id uuid)
returns numeric
language sql
stable
set search_path = ''
as $$
  select hobbs_end
  from public.flight_logs
  where aircraft_id = p_aircraft_id
    and hobbs_end > 0
    and hobbs_end < 'Infinity'::numeric
    and not coalesce(is_test_mode, false)
  order by end_time desc nulls last, created_at desc, id desc
  limit 1;
$$;

revoke all on function private.aircraft_airswitch_hours(uuid) from public, anon, authenticated, service_role;
grant execute on function private.aircraft_airswitch_hours(uuid) to authenticated, service_role;

create view public.maintenance_milestone_schedule
with (security_invoker = true)
as
select milestone.*,
  case when milestone.due_meter = 'airswitch' then private.aircraft_airswitch_hours(aircraft.id)
       else coalesce(aircraft.total_hours, 0)
  end as current_meter_hours
from public.maintenance_milestones milestone
join public.aircraft aircraft on aircraft.id = milestone.aircraft_id;

revoke all on public.maintenance_milestone_schedule from public, anon, authenticated, service_role;
grant select on public.maintenance_milestone_schedule to authenticated, service_role;

create function private.maintenance_due_status(
  milestone public.maintenance_milestones,
  current_meter_hours numeric
)
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when milestone.is_one_time and milestone.status = 'completed' then 'completed'
    when milestone.next_due_hours < current_meter_hours or milestone.next_due_date < current_date then 'overdue'
    -- Losing a reading must not clear a due or overdue check.
    when milestone.due_meter = 'airswitch' and current_meter_hours is null
      and milestone.next_due_hours is not null and milestone.status in ('due', 'overdue') then milestone.status
    when milestone.next_due_hours = current_meter_hours or milestone.next_due_date = current_date then 'due'
    else 'upcoming'
  end;
$$;
revoke all on function private.maintenance_due_status(public.maintenance_milestones, numeric)
  from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.prepare_maintenance_milestone()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_aircraft_hours numeric;
begin
  new.title := btrim(coalesce(new.title, ''));
  new.description := nullif(btrim(coalesce(new.description, '')), '');
  new.type := coalesce(new.type, 'hours');
  new.is_one_time := coalesce(new.is_one_time, false);

  -- Older Aircraft-form clients supplied only due_condition and due_value.
  -- Normalize that shape into an explicit one-time milestone before validating.
  if new.next_due_hours is null
    and new.next_due_date is null
    and nullif(btrim(coalesce(new.due_value, '')), '') is not null
  then
    if new.due_condition = 'date' then
      begin
        new.next_due_date := new.due_value::date;
      exception when others then
        raise exception 'Maintenance due date must be a valid date';
      end;
      new.type := 'calendar';
      if coalesce(new.interval_months, 0) <= 0 then
        new.is_one_time := true;
      end if;
    else
      begin
        new.next_due_hours := new.due_value::numeric;
      exception when others then
        raise exception 'Maintenance due meter reading must be a valid number';
      end;
      new.type := 'hours';
      if coalesce(new.interval_hours, 0) <= 0 then
        new.is_one_time := true;
      end if;
    end if;
  end if;

  new.due_condition := case new.type when 'calendar' then 'date' else 'hours' end;
  new.updated_at := now();

  if new.title = '' then
    raise exception 'Maintenance milestone name is required';
  end if;
  if new.next_due_hours is not null and new.next_due_hours < 0 then
    raise exception 'Maintenance due meter reading cannot be negative';
  end if;
  if new.type in ('hours', 'both') and not new.is_one_time and coalesce(new.interval_hours, 0) <= 0 then
    raise exception 'An hours-based recurring milestone needs an interval greater than zero';
  end if;
  if new.type in ('calendar', 'both') and not new.is_one_time and coalesce(new.interval_months, 0) <= 0 then
    raise exception 'A calendar-based recurring milestone needs an interval greater than zero';
  end if;

  if new.scheduling_pending then
    if tg_op = 'UPDATE' and not old.scheduling_pending then
      raise exception 'An existing scheduled check cannot be changed to pending setup';
    end if;
    if new.next_due_hours is null and new.next_due_date is null
      and new.completed_at is null and new.last_completed_date is null and new.last_completed_tach is null then
      new.status := 'upcoming';
      new.due_value := '';
      return new;
    end if;
    new.scheduling_pending := false;
  end if;
  if new.type in ('hours', 'both') and new.next_due_hours is null and new.status <> 'completed' then
    raise exception 'An hours-based milestone needs a next due meter reading';
  end if;
  if new.type in ('calendar', 'both') and new.next_due_date is null and new.status <> 'completed' then
    raise exception 'A calendar-based milestone needs a next due date';
  end if;

  select case
    when new.due_meter = 'airswitch' then private.aircraft_airswitch_hours(new.aircraft_id)
    else coalesce(aircraft.total_hours, 0)
  end into v_aircraft_hours
  from public.aircraft where id = new.aircraft_id;
  if new.is_one_time and new.status = 'completed' then
    return new;
  end if;

  new.status := private.maintenance_due_status(new, v_aircraft_hours);

  new.due_value := case
    when new.type = 'calendar' then coalesce(new.next_due_date::text, '')
    when new.type = 'both' then concat_ws(' / ', new.next_due_hours::text, new.next_due_date::text)
    else coalesce(new.next_due_hours::text, '')
  end;
  return new;
end;
$function$;

create or replace function public.refresh_maintenance_milestone_statuses()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  update public.maintenance_milestones milestone
  set updated_at = now()
  from public.maintenance_milestone_schedule schedule
  where schedule.id = milestone.id
    and milestone.status is distinct from private.maintenance_due_status(milestone, schedule.current_meter_hours);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Reconcile immediately when actual Airswitch readings are added, edited, or removed.
create function private.refresh_maintenance_after_airswitch_log_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_aircraft_ids uuid[];
  v_aircraft_id uuid;
  v_reading numeric;
begin
  if tg_op = 'INSERT' then
    if new.hobbs_end is null or coalesce(new.is_test_mode, false) then return null; end if;
    v_aircraft_ids := array[new.aircraft_id];
  elsif tg_op = 'DELETE' then
    if old.hobbs_end is null or coalesce(old.is_test_mode, false) then return null; end if;
    v_aircraft_ids := array[old.aircraft_id];
  else
    if (old.hobbs_end is null and new.hobbs_end is null)
      or (new.aircraft_id, new.hobbs_end, new.end_time, new.created_at, new.is_test_mode)
        is not distinct from (old.aircraft_id, old.hobbs_end, old.end_time, old.created_at, old.is_test_mode)
    then return null; end if;
    v_aircraft_ids := array[old.aircraft_id, new.aircraft_id];
  end if;

  for v_aircraft_id in
    select aircraft.id
    from public.aircraft aircraft
    where aircraft.id = any(v_aircraft_ids)
      and exists (
        select 1 from public.maintenance_milestones milestone
        where milestone.aircraft_id = aircraft.id and milestone.due_meter = 'airswitch'
          and milestone.status <> 'completed'
      )
    order by aircraft.id
  loop
    v_reading := private.aircraft_airswitch_hours(v_aircraft_id);

    update public.maintenance_milestones milestone
    set updated_at = now()
    where milestone.aircraft_id = v_aircraft_id
      and milestone.due_meter = 'airswitch'
      and milestone.status is distinct from private.maintenance_due_status(milestone, v_reading);
  end loop;

  return null;
end;
$$;

revoke all on function private.refresh_maintenance_after_airswitch_log_change()
  from public, anon, authenticated, service_role;

create trigger refresh_maintenance_after_airswitch_log_change
after insert or delete or update of aircraft_id, hobbs_end, end_time, created_at, is_test_mode on public.flight_logs
for each row execute function private.refresh_maintenance_after_airswitch_log_change();

CREATE OR REPLACE FUNCTION public.send_maintenance_due_notifications()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  milestone_row record;
  v_urgent_hours numeric := 10;
  v_upcoming_hours numeric := 25;
  v_urgent_days integer := 7;
  v_upcoming_days integer := 30;
  v_level text;
  v_snapshot text;
  v_inserted integer;
  v_sent integer := 0;
  v_message text;
  v_hours_triggered boolean;
  v_days_triggered boolean;
begin
  perform public.refresh_maintenance_milestone_statuses();

  select
    coalesce((settings ->> 'urgentReminderHours')::numeric, 10),
    coalesce((settings ->> 'upcomingReminderHours')::numeric, 25),
    coalesce((settings ->> 'urgentReminderDays')::integer, 7),
    coalesce((settings ->> 'upcomingReminderDays')::integer, 30)
  into v_urgent_hours, v_upcoming_hours, v_urgent_days, v_upcoming_days
  from public.maintenance_settings
  order by updated_at desc nulls last
  limit 1;

  for milestone_row in
    select
      milestone.id,
      milestone.aircraft_id,
      milestone.title,
      milestone.status,
      milestone.next_due_hours,
      milestone.next_due_date,
      milestone.due_meter,
      aircraft.registration,
      milestone.next_due_hours - milestone.current_meter_hours as hours_remaining,
      milestone.next_due_date - current_date as days_remaining
    from public.maintenance_milestone_schedule milestone
    join public.aircraft aircraft on aircraft.id = milestone.aircraft_id
    where milestone.status <> 'completed'
      and not aircraft.is_archived
  loop
    v_level := case
      when milestone_row.status = 'overdue' then 'overdue'
      when milestone_row.status = 'due'
        or (milestone_row.hours_remaining is not null and milestone_row.hours_remaining <= v_urgent_hours)
        or (milestone_row.days_remaining is not null and milestone_row.days_remaining <= v_urgent_days)
      then 'urgent'
      when (milestone_row.hours_remaining is not null and milestone_row.hours_remaining <= v_upcoming_hours)
        or (milestone_row.days_remaining is not null and milestone_row.days_remaining <= v_upcoming_days)
      then 'upcoming'
      else null
    end;

    if v_level is null then continue; end if;

    v_hours_triggered := milestone_row.hours_remaining is not null
      and case v_level
        when 'urgent' then milestone_row.hours_remaining <= v_urgent_hours
        when 'upcoming' then milestone_row.hours_remaining <= v_upcoming_hours
        else false
      end;
    v_days_triggered := milestone_row.days_remaining is not null
      and case v_level
        when 'urgent' then milestone_row.days_remaining <= v_urgent_days
        when 'upcoming' then milestone_row.days_remaining <= v_upcoming_days
        else false
      end;

    v_snapshot := concat_ws(
      '|',
      coalesce(milestone_row.next_due_hours::text, '-'),
      coalesce(milestone_row.next_due_date::text, '-'),
      case when milestone_row.due_meter = 'airswitch' then 'airswitch' end
    );
    insert into public.maintenance_alert_deliveries(milestone_id, alert_level, snapshot_key)
    values (milestone_row.id, v_level, v_snapshot)
    on conflict do nothing;
    get diagnostics v_inserted = row_count;
    if v_inserted = 0 then continue; end if;

    v_message := milestone_row.registration || ' — ' || milestone_row.title || ': ' ||
      case
        when v_level = 'overdue' then 'maintenance is overdue.'
        when v_level = 'urgent' and not v_hours_triggered and not v_days_triggered
        then 'check the Airswitch reading to confirm maintenance status.'
        when v_hours_triggered and v_days_triggered
        then 'due in ' || greatest(milestone_row.hours_remaining, 0)::numeric(10,1)
          || case when milestone_row.due_meter = 'airswitch' then ' Airswitch' else ' tach' end || ' hours or ' || greatest(milestone_row.days_remaining, 0) || ' days, whichever occurs first.'
        when v_hours_triggered
        then 'due in ' || greatest(milestone_row.hours_remaining, 0)::numeric(10,1) || case when milestone_row.due_meter = 'airswitch' then ' Airswitch' else ' tach' end || ' hours.'
        else 'due in ' || greatest(milestone_row.days_remaining, 0) || ' days.'
      end;

    insert into public.notifications(user_id, type, title, message, metadata)
    select admin_id, 'reminder',
      case v_level
        when 'overdue' then 'Maintenance overdue'
        when 'urgent' then 'Maintenance due soon'
        else 'Upcoming maintenance'
      end,
      v_message,
      jsonb_build_object(
        'aircraft_id', milestone_row.aircraft_id,
        'milestone_id', milestone_row.id,
        'maintenance_alert_level', v_level,
        'route', '/maintenance'
      )
    from (
      select id as admin_id from public.users where role = 'admin'
      union
      select user_id from public.user_roles where role = 'admin'
    ) admins;
    v_sent := v_sent + 1;
  end loop;

  return v_sent;
end;
$function$;

CREATE OR REPLACE FUNCTION public.complete_maintenance_milestone(p_milestone_id uuid, p_completed_date date, p_completed_tach numeric, p_next_due_hours numeric DEFAULT NULL::numeric, p_next_due_date date DEFAULT NULL::date, p_notes text DEFAULT NULL::text, p_operation_id uuid DEFAULT gen_random_uuid())
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
declare
  v_milestone public.maintenance_milestones%rowtype;
  v_aircraft public.aircraft%rowtype;
  v_completion_id uuid;
  v_current_hours numeric;
  v_previous_hours numeric;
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
    and due_meter = v_milestone.due_meter
    and case
      when due_meter = 'airswitch' then hobbs_hours = p_completed_tach
      else completed_tach = p_completed_tach
    end;
  if v_completion_id is not null then return v_completion_id; end if;

  select * into v_aircraft
  from public.aircraft
  where id = v_milestone.aircraft_id
  for no key update;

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
  if v_milestone.due_meter = 'airswitch' then
    v_current_hours := private.aircraft_airswitch_hours(v_aircraft.id);
    v_previous_hours := v_milestone.last_completed_airswitch;
    if v_current_hours is null then
      raise exception 'Log an Airswitch end reading before completing this check';
    end if;
  else
    v_current_hours := coalesce(v_aircraft.total_hours, 0);
    v_previous_hours := v_milestone.last_completed_tach;
  end if;
  if p_completed_tach is null or p_completed_tach < 0
    or p_completed_tach > v_current_hours then
    raise exception 'Maintenance completion reading is outside the aircraft recorded hours';
  end if;
  if v_previous_hours is not null and p_completed_tach < v_previous_hours then
    raise exception 'Maintenance completion reading precedes the previous completion';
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
      raise exception 'Next due reading must be after the completion reading';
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
    due_meter,
    tach_hours,
    hobbs_hours,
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
    v_milestone.due_meter,
    case when v_milestone.due_meter = 'tach' then p_completed_tach end,
    case when v_milestone.due_meter = 'airswitch' then p_completed_tach end,
    case when v_milestone.due_meter = 'tach' then p_completed_tach end,
    v_effective_next_hours,
    v_effective_next_date,
    nullif(btrim(coalesce(p_notes, '')), ''),
    p_operation_id
  )
  returning id into v_completion_id;

  update public.maintenance_milestones
  set last_completed_date = p_completed_date,
      last_completed_tach = case when due_meter = 'tach' then p_completed_tach else last_completed_tach end,
      last_completed_airswitch = case when due_meter = 'airswitch' then p_completed_tach else last_completed_airswitch end,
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
      'due_meter', v_milestone.due_meter,
      'completed_tach', case when v_milestone.due_meter = 'tach' then p_completed_tach end,
      'completed_airswitch', case when v_milestone.due_meter = 'airswitch' then p_completed_tach end,
      'next_due_hours', v_effective_next_hours,
      'next_due_date', v_effective_next_date,
      'notes', nullif(btrim(coalesce(p_notes, '')), '')
    )
  );

  return v_completion_id;
end;
$function$;

do $$
declare
  v_definition text := pg_get_functiondef('public.reconcile_aircraft_maintenance_status(uuid,text)'::regprocedure);
  v_aircraft_lock text := E'where id = p_aircraft_id\n  for update;';
begin
  if strpos(v_definition, v_aircraft_lock) = 0 then
    raise exception 'Could not locate aircraft row lock for maintenance reconciliation';
  end if;
  execute replace(v_definition, v_aircraft_lock, E'where id = p_aircraft_id\n  for no key update;');
end;
$$;

select private.assert_function_permission_manifest();
