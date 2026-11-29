alter table public.maintenance_milestones add column scheduling_pending boolean not null default false;
comment on column public.maintenance_milestones.scheduling_pending is 'Check type added without deadlines; cleared when its own required deadlines are supplied.';
do $$
declare d text;
begin
 d:=pg_get_functiondef('public.prepare_maintenance_milestone()'::regprocedure);
 d:=replace(d, '  if new.type in (''hours'', ''both'') and new.next_due_hours is null and new.status <> ''completed'' then', '
  if new.scheduling_pending then
    if tg_op = ''UPDATE'' and not old.scheduling_pending then
      raise exception ''An existing scheduled check cannot be changed to pending setup'';
    end if;
    if new.next_due_hours is null and new.next_due_date is null
      and new.completed_at is null and new.last_completed_date is null and new.last_completed_tach is null then
      new.status := ''upcoming'';
      new.due_value := '''';
      return new;
    end if;
    new.scheduling_pending := false;
  end if;
  if new.type in (''hours'', ''both'') and new.next_due_hours is null and new.status <> ''completed'' then');
 if d not like '%An existing scheduled check%' then raise exception 'Could not install pending scheduling validation'; end if;
 execute d;
end $$;
