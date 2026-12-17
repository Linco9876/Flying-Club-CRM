create schema private;

create table public.flight_logs (
  id integer primary key,
  start_tach numeric,
  end_tach numeric,
  tach_start numeric(8, 1) not null default 0,
  tach_end numeric(8, 1) not null default 0,
  observations text
);

insert into public.flight_logs (id, start_tach, end_tach, tach_start, tach_end)
values (1, 10, 12.6, 10, 13);

\ir ../../supabase/migrations/20261217035345_keep_flight_log_vdo_readings_in_sync.sql

do $$
declare
  log public.flight_logs;
begin
  update public.flight_logs set observations = 'Existing entry' where id = 1 returning * into log;
  assert log.end_tach = 12.6 and log.tach_end = 13, 'A notes edit must leave historical readings alone';

  update public.flight_logs set end_tach = 12.7 where id = 1 returning * into log;
  assert log.end_tach = 12.7 and log.tach_end = 12.7, 'A current-field edit must update the legacy copy';

  update public.flight_logs set tach_start = 10.1 where id = 1 returning * into log;
  assert log.start_tach = 10.1 and log.tach_start = 10.1, 'A legacy-field edit must update the current copy';

  update public.flight_logs set end_tach = 12.8, tach_end = 13.1 where id = 1 returning * into log;
  assert log.end_tach = 12.8 and log.tach_end = 12.8, 'Conflicting edits must use the current field';

  insert into public.flight_logs (id, start_tach, end_tach) values (2, 21.1, 22.15) returning * into log;
  assert log.start_tach = 21.1 and log.tach_start = 21.1, 'Current-field inserts must populate the legacy copy';
  assert log.end_tach = 22.2 and log.tach_end = 22.2, 'Both copies must have the same meter precision';

  insert into public.flight_logs (id, tach_start, tach_end) values (3, 31.2, 33.4) returning * into log;
  assert log.start_tach = 31.2 and log.end_tach = 33.4, 'Legacy inserts must populate the current copy';

  insert into public.flight_logs (id) values (4) returning * into log;
  assert log.start_tach is null and log.end_tach is null, 'Missing meter readings must remain missing';

  update public.flight_logs set end_tach = null where id = 3 returning * into log;
  assert log.end_tach is null and log.tach_end = 0, 'Clearing the current field must clear the legacy copy';
end;
$$;
