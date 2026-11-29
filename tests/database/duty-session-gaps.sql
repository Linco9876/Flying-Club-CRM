begin;
do $test$
declare
  u uuid; n integer := 0; total numeric; assessment jsonb; open_id uuid;
begin
  for u in select id from public.users u
    where is_active and not exists(select 1 from duty_periods d where d.instructor_id=u.id and (status='active' or duty_date between '2040-02-01' and '2040-02-03'))
    order by id limit 2
  loop
    n := n+1;
    insert into duty_periods(instructor_id,duty_date,status,entry_source,actual_start,actual_end)
    values
      (u,'2040-02-01','completed','manual','2040-02-01 08:00 Australia/Sydney','2040-02-01 10:00 Australia/Sydney'),
      (u,'2040-02-01','completed','mobile','2040-02-01 16:00 Australia/Sydney','2040-02-01 18:00 Australia/Sydney'),
      -- Nested/overlapping duplicate must not add time.
      (u,'2040-02-01','completed','manual','2040-02-01 08:30 Australia/Sydney','2040-02-01 09:30 Australia/Sydney');
    select sum(extract(epoch from (ends_at-starts_at))/3600) into total
    from private.instructor_duty_windows(u,'2040-02-01 00:00 Australia/Sydney','2040-02-02 00:00 Australia/Sydney','2040-02-02 00:00 Australia/Sydney',null);
    if total <> 4 then raise exception 'Separate/overlapping sessions counted as % instead of 4',total; end if;
    assessment := private.assess_instructor_duty_booking_span_base(u,'2040-02-01 11:00 Australia/Sydney','2040-02-01 12:00 Australia/Sydney',null,true);
    if (assessment->>'forecastAccumulatedDutyHours')::numeric <> 5 or (assessment->>'forecastDutyHours')::numeric <> 10 then
      raise exception 'Forecast should count 5 hours within a separate 10-hour span: %',assessment;
    end if;
    assessment := private.assess_instructor_duty_booking_span_base(u,'2040-02-02 11:00 Australia/Sydney','2040-02-02 12:00 Australia/Sydney',null,true);
    if (assessment->>'rolling14DutyHours')::numeric <> 5 or (assessment->>'rolling7DutyHours')::numeric <> 5 then
      raise exception 'Rolling totals include gaps: %',assessment;
    end if;
    insert into duty_periods(instructor_id,duty_date,status,entry_source,actual_start)
    values(u,'2040-02-02','active','mobile','2040-02-02 08:00 Australia/Sydney') returning id into open_id;
    select sum(extract(epoch from (ends_at-starts_at))/3600) into total
    from private.instructor_duty_windows(u,'2040-02-02 00:00 Australia/Sydney','2040-02-03 00:00 Australia/Sydney','2040-02-02 10:00 Australia/Sydney',null);
    if total <> 2 then raise exception 'Open session not capped at assessment time: %',total; end if;
    -- Overnight duty is clipped by the rolling-window caller, not counted twice.
    insert into duty_periods(instructor_id,duty_date,status,entry_source,actual_start,actual_end)
    values(u,'2040-01-31','completed','mobile','2040-01-31 23:00 Australia/Sydney','2040-02-01 01:00 Australia/Sydney');
    select sum(extract(epoch from(least(ends_at,'2040-02-01 02:00 Australia/Sydney'::timestamptz)-greatest(starts_at,'2040-02-01 00:00 Australia/Sydney'::timestamptz)))/3600) into total
    from private.instructor_duty_windows(u,'2040-02-01 00:00 Australia/Sydney','2040-02-01 02:00 Australia/Sydney','2040-02-03 00:00 Australia/Sydney',null);
    if total <> 1 then raise exception 'Overnight clipping failed: %',total; end if;
  end loop;
  if n <> 2 then raise exception 'Two independent user fixtures required'; end if;
end;
$test$;
select 'PASS: two users, separate sessions, nested overlaps, same-day forecast, rolling 7/14-day totals, open session and overnight clipping' result;
rollback;
