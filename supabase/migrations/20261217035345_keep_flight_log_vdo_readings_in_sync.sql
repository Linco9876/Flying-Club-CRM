create function private.sync_flight_log_vdo_readings()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    -- Zero is the legacy default when a flight has no meter reading.
    new.start_tach := coalesce(new.start_tach, nullif(new.tach_start, 0));
    new.end_tach := coalesce(new.end_tach, nullif(new.tach_end, 0));
  else
    -- Honour an edit from either field. The aircraft log's field wins if both change.
    new.start_tach := case
      when new.start_tach is distinct from old.start_tach then new.start_tach
      when new.tach_start is distinct from old.tach_start then new.tach_start
      else coalesce(new.start_tach, nullif(new.tach_start, 0))
    end;
    new.end_tach := case
      when new.end_tach is distinct from old.end_tach then new.end_tach
      when new.tach_end is distinct from old.tach_end then new.tach_end
      else coalesce(new.end_tach, nullif(new.tach_end, 0))
    end;
  end if;

  -- Keep the same one-decimal precision as the legacy columns.
  new.start_tach := round(new.start_tach, 1);
  new.end_tach := round(new.end_tach, 1);
  new.tach_start := coalesce(new.start_tach, 0);
  new.tach_end := coalesce(new.end_tach, 0);
  return new;
end;
$$;

revoke all on function private.sync_flight_log_vdo_readings() from public, anon, authenticated;

create trigger a000_sync_flight_log_vdo_readings
before insert or update of start_tach, end_tach, tach_start, tach_end on public.flight_logs
for each row execute function private.sync_flight_log_vdo_readings();
