alter table public.aircraft
  add column duplicated_from_aircraft_id uuid references public.aircraft(id) on delete set null;
comment on column public.aircraft.duplicated_from_aircraft_id is 'Source aircraft used at creation to copy maintenance check definitions only.';

create or replace function public.copy_duplicated_aircraft_check_types()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if new.duplicated_from_aircraft_id is null then return new; end if;
  if new.duplicated_from_aircraft_id = new.id then
    raise exception 'An aircraft cannot be duplicated from itself';
  end if;

  -- Whitelist definitions only. Never copy operational deadlines or history.
  insert into public.maintenance_milestones (
    aircraft_id, title, type, due_condition, due_value,
    interval_hours, interval_months, description, is_one_time,
    warning_threshold, scheduling_pending
  )
  select new.id, source.title, source.type, source.due_condition, '',
    source.interval_hours, source.interval_months, source.description,
    source.is_one_time, source.warning_threshold, true
  from (
    select distinct on (title, type) *
    from public.maintenance_milestones
    where aircraft_id = new.duplicated_from_aircraft_id
    order by title, type, updated_at desc nulls last, created_at desc nulls last, id
  ) source;
  return new;
end;
$$;

revoke all on function public.copy_duplicated_aircraft_check_types() from public, anon, authenticated;
create trigger copy_duplicated_aircraft_check_types_trigger
after insert on public.aircraft
for each row execute function public.copy_duplicated_aircraft_check_types();
