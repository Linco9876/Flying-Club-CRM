-- Regression check: explanations propagate through booking and supervision paths.
-- No changes to operational data are retained.
begin;
do $$
declare person uuid; assessment jsonb; warning jsonb; start_at timestamptz;
begin
  select instructor_id into strict person from senior_instructor_authorisations where is_active limit 1;
  start_at := ((now() at time zone 'Australia/Sydney')::date + time '06:00') at time zone 'Australia/Sydney';
  assessment := public.assess_instructor_duty_booking(person,start_at,start_at+interval '30 days',null);
  if assessment->>'result' <> 'warning' then raise exception 'Expected long-duty warning'; end if;
  for warning in select value from jsonb_array_elements(assessment->'warnings') loop
    if length(warning->>'message') < 100 or warning->>'message' not like '%Australia/Sydney%' then
      raise exception 'Missing duty explanation: %', warning;
    end if;
    if warning->>'code'='MAX_DAILY_BOOKED_FLIGHT' then raise exception 'Obsolete booked-flight warning surfaced'; end if;
  end loop;
  assessment := private.assess_instructor_duty_booking_span_base(person,start_at,start_at+interval '30 days',null,true);
  if assessment->'warnings'->0->>'message' not like '%already includes briefing/debriefing%' then
    raise exception 'Missing supervision coverage explanation';
  end if;
end $$;
rollback;
