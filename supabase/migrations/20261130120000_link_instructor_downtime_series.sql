alter table public.instructor_absences
  add column if not exists recurrence_series_id uuid;

create index if not exists instructor_absences_recurrence_series_idx
  on public.instructor_absences (recurrence_series_id)
  where recurrence_series_id is not null;

create or replace function public.save_instructor_downtime_series(
  p_anchor_id uuid,
  p_expected_series_id uuid,
  p_periods jsonb
) returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  anchor public.instructor_absences%rowtype;
  owner_id uuid;
  series_id uuid;
  existing_count integer;
  changed_count integer;
  occurrence_limit integer;
begin
  if jsonb_typeof(p_periods) is distinct from 'array' then
    raise exception 'Provide the downtime events to save.';
  end if;
  if p_expected_series_id is null and jsonb_array_length(p_periods) < 2 then
    raise exception 'A downtime series requires at least two events.';
  end if;

  select * into anchor from public.instructor_absences where id = p_anchor_id;
  owner_id := coalesce(anchor.user_id, anchor.instructor_id);
  if owner_id is null then
    raise exception 'This downtime period could not be found. Refresh the calendar and try again.';
  end if;
  if auth.uid() is null or not (
    public.current_user_is_admin() or (owner_id = auth.uid() and public.current_user_has_staff_role())
  ) then
    raise exception 'You do not have permission to change this downtime series.' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('instructor-downtime:' || owner_id::text, 0));
  select * into anchor from public.instructor_absences where id = p_anchor_id for update;
  if not found or anchor.recurrence_series_id is distinct from p_expected_series_id then
    raise exception 'This downtime series has changed. Reopen it and try again.';
  end if;

  select count(id) into existing_count
  from jsonb_to_recordset(p_periods) as period(id uuid);
  if not exists (select 1 from jsonb_to_recordset(p_periods) as period(id uuid) where period.id = p_anchor_id) then
    raise exception 'The selected downtime event must be included.';
  end if;

  if p_expected_series_id is null then
    select max_recurrence_occurrences into occurrence_limit from public.booking_rules_settings
    order by updated_at desc nulls last, id desc limit 1;
    occurrence_limit := coalesce(occurrence_limit, 12);
    if jsonb_array_length(p_periods) > occurrence_limit then
      raise exception 'Choose no more than % total downtime events.', occurrence_limit;
    end if;
    series_id := gen_random_uuid();
  else
    series_id := p_expected_series_id;
    if existing_count <> jsonb_array_length(p_periods) or existing_count <> (
      select count(*) from public.instructor_absences
      where recurrence_series_id = series_id and coalesce(user_id, instructor_id) = owner_id
    ) then
      raise exception 'This downtime series has changed. Reopen it and try again.';
    end if;
  end if;

  if exists (
    select 1 from jsonb_to_recordset(p_periods) as period(start_date date, end_date date, start_time time, end_time time)
    where start_date is null or end_date is null or end_date < start_date
       or (start_time is null) <> (end_time is null) or start_time >= end_time
  ) then
    raise exception 'Each downtime event needs valid dates and either both times or all-day downtime.';
  end if;

  update public.instructor_absences as absence
  set recurrence_series_id = series_id,
      start_date = period.start_date,
      end_date = period.end_date,
      start_time = period.start_time,
      end_time = period.end_time,
      reason = period.reason,
      available_for_supervision = period.available_for_supervision
  from jsonb_to_recordset(p_periods) as period(
    id uuid, updated_at timestamptz, start_date date, end_date date,
    start_time time, end_time time, reason text, available_for_supervision boolean
  )
  where absence.id = period.id
    and coalesce(absence.user_id, absence.instructor_id) = owner_id
    and absence.recurrence_series_id is not distinct from p_expected_series_id
    and absence.updated_at = period.updated_at;

  get diagnostics changed_count = row_count;
  if changed_count <> existing_count then
    raise exception 'A downtime event changed while you were editing. Reopen the series and try again.';
  end if;

  if p_expected_series_id is null and existing_count < jsonb_array_length(p_periods) then
    insert into public.instructor_absences (
      user_id, instructor_id, recurrence_series_id, start_date, end_date,
      start_time, end_time, reason, available_for_supervision
    )
    select owner_id, owner_id, series_id, start_date, end_date, start_time, end_time, reason, available_for_supervision
    from jsonb_to_recordset(p_periods) as period(
      id uuid, start_date date, end_date date, start_time time, end_time time, reason text, available_for_supervision boolean
    )
    where period.id is null;
  end if;
end;
$$;

revoke all on function public.save_instructor_downtime_series(uuid, uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_instructor_downtime_series(uuid, uuid, jsonb) to authenticated;

insert into private.function_permission_manifest (
  signature, function_name, classification, allowed_roles, security_definer, fixed_search_path, rationale, reviewed_at
) values (
  'public.save_instructor_downtime_series(p_anchor_id uuid, p_expected_series_id uuid, p_periods jsonb)',
  'save_instructor_downtime_series', 'authenticated_self_service', array['authenticated']::text[], false, true,
  'Applies a complete downtime series change atomically for the instructor who owns it or an administrator, subject to row-level security.',
  date '2026-11-30'
)
on conflict (signature) do update set allowed_roles = excluded.allowed_roles, reviewed_at = excluded.reviewed_at;

select private.assert_function_permission_manifest();
