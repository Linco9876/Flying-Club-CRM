-- Count separate clock sessions for every instructor without changing source records.
CREATE OR REPLACE FUNCTION private.instructor_duty_windows(p_instructor_id uuid, p_from timestamp with time zone, p_to timestamp with time zone, p_now timestamp with time zone DEFAULT now(), p_exclude_booking_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(duty_date date, starts_at timestamp with time zone, ends_at timestamp with time zone, duty_time_source text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'private'
AS $function$
  -- Preserve separate clock sessions; range_agg merges overlapping/adjacent
  -- records without filling genuine off-duty gaps.
  with recorded_sessions as (
    select coalesce(d.actual_start,d.planned_start) as starts_at,
      case when d.status='active' then least(p_now,p_to)
        else coalesce(d.actual_end,d.planned_end) end as ends_at
    from public.duty_periods d
    where d.instructor_id=p_instructor_id
      and d.status in ('active','completed')
      and coalesce(d.entry_source,'manual') in ('manual','mobile')
  ), recorded_union as (
    select range_agg(tstzrange(starts_at,ends_at,'[)')) as periods
    from recorded_sessions
    where ends_at > starts_at and starts_at < p_to and ends_at > p_from
  ), recorded_daily as (
    select (lower(period) at time zone 'Australia/Sydney')::date as local_duty_date,
      lower(period) as starts_at, upper(period) as ends_at
    from recorded_union cross join lateral unnest(periods) as period
  ),
  booking_activity as (
    select b.id, b.start_time, b.end_time
    from public.bookings b
    where b.instructor_id = p_instructor_id
      and b.id is distinct from p_exclude_booking_id
      and b.deleted_at is null
      and b.status not in ('cancelled', 'no-show')
      and coalesce(b.has_conflict, false) is false
      and b.start_time < p_to
      and b.end_time > p_from

    union

    select b.id, b.start_time, b.end_time
    from public.bookings b
    where b.supervising_instructor_id = p_instructor_id
      and b.id is distinct from p_exclude_booking_id
      and b.deleted_at is null
      and b.status not in ('cancelled', 'no-show')
      and b.supervision_status in ('assigned', 'acknowledged')
      and b.start_time < p_to
      and b.end_time > p_from
  ),
  booking_daily as (
    select
      (a.start_time at time zone 'Australia/Sydney')::date as local_duty_date,
      min(a.start_time) - interval '30 minutes' as starts_at,
      max(a.end_time) + interval '30 minutes' as ends_at
    from booking_activity a
    group by 1
  )
  select r.local_duty_date, r.starts_at, r.ends_at, 'duty-clock'::text
  from recorded_daily r
  where r.ends_at > r.starts_at

  union all

  select b.local_duty_date, b.starts_at, b.ends_at, 'booking-fallback-30-minutes'::text
  from booking_daily b
  where b.ends_at > b.starts_at
    and not exists (
      select 1 from recorded_sessions r
      where r.ends_at > r.starts_at
        and r.starts_at < ((b.local_duty_date + 1)::timestamp at time zone 'Australia/Sydney')
        and r.ends_at > (b.local_duty_date::timestamp at time zone 'Australia/Sydney')
    );
$function$;

CREATE OR REPLACE FUNCTION private.assess_instructor_duty_booking_span_base(p_instructor_id uuid, p_start timestamp with time zone, p_end timestamp with time zone, p_exclude_booking_id uuid, p_window_includes_preparation boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_rules public.booking_rules_settings%rowtype;
  v_now timestamptz := now();
  v_day_start timestamptz;
  v_day_end timestamptz;
  v_forecast_start timestamptz;
  v_forecast_end timestamptz;
  v_previous_end timestamptz;
  v_open_duty_start timestamptz;
  v_duty_hours numeric := 0;
  v_accumulated_hours numeric := 0;
  v_booked_hours numeric := 0;
  v_effective_limit numeric := 0;
  v_min_rest numeric := 0;
  v_rest_hours numeric;
  v_rolling_7 numeric := 0;
  v_rolling_14 numeric := 0;
  v_rolling_28_flight numeric := 0;
  v_rolling_365_flight numeric := 0;
  v_late_finish_time time := time '22:00';
  v_early_start_time time := time '07:00';
  v_late_count integer := 0;
  v_has_36_hour_gap boolean := false;
  v_off_days integer := 0;
  v_candidate_date date;
  v_candidate_is_today boolean := false;
  v_has_recorded_duty boolean := false;
  v_warnings jsonb := '[]'::jsonb;
  v_codes text[] := array[]::text[];
  v_enabled boolean := true;
  v_max_gap numeric;
  v_context text;
  v_person text;
begin
  if p_instructor_id is null or p_start is null or p_end is null or p_end <= p_start then
    return jsonb_build_object(
      'result', 'cannot_assess',
      'warnings', '[]'::jsonb,
      'message', 'Instructor and valid booking times are required.',
      'engineVersion', 'duty-v4-session-intervals'
    );
  end if;

  select * into v_rules
  from public.booking_rules_settings
  order by updated_at desc nulls last
  limit 1;

  if found then
    v_enabled := coalesce(v_rules.fatigue_rules_enabled, true);
    v_min_rest := coalesce(v_rules.fatigue_min_rest_hours, 12);
    v_late_finish_time := coalesce(v_rules.fatigue_late_finish_time::time, time '22:00');
    v_early_start_time := coalesce(v_rules.fatigue_early_start_time::time, time '07:00');
  else
    v_min_rest := 12;
  end if;

  if not v_enabled then
    return jsonb_build_object(
      'result', 'clear',
      'warnings', '[]'::jsonb,
      'ruleCodes', '[]'::jsonb,
      'engineVersion', 'duty-v4-session-intervals',
      'rulesEnabled', false
    );
  end if;

  v_candidate_date := (p_start at time zone 'Australia/Sydney')::date;
  v_candidate_is_today := v_candidate_date = (v_now at time zone 'Australia/Sydney')::date;
  v_day_start := (v_candidate_date::timestamp at time zone 'Australia/Sydney');
  v_day_end := v_day_start + interval '1 day';

  select exists (
    select 1
    from public.duty_periods d
    where d.instructor_id = p_instructor_id
      and d.status in ('active', 'completed')
      and coalesce(d.entry_source, 'manual') in ('manual', 'mobile')
      and coalesce(d.actual_start, d.planned_start) < v_day_end
      and coalesce(
        d.actual_end,
        d.planned_end,
        case when d.status = 'active' then v_now end
      ) > v_day_start
  )
  into v_has_recorded_duty;

  select min(source_start), max(source_end)
  into v_forecast_start, v_forecast_end
  from (
    select
      case when v_has_recorded_duty or p_window_includes_preparation then p_start else p_start - interval '30 minutes' end as source_start,
      case when v_has_recorded_duty or p_window_includes_preparation then p_end else p_end + interval '30 minutes' end as source_end

    union all

    select w.starts_at, w.ends_at
    from private.instructor_duty_windows(
      p_instructor_id,
      v_day_start,
      v_day_end,
      v_now,
      p_exclude_booking_id
    ) w
  ) duty_sources;

  v_duty_hours := greatest(0, extract(epoch from (v_forecast_end - v_forecast_start)) / 3600.0);

  -- Daily span is a separate control. Rolling totals count actual intervals,
  -- plus the proposed booking, without bridging clocked-off gaps.
  if v_has_recorded_duty then
    with intervals as (
      select tstzrange(p_start,p_end,'[)') as period
      union all
      select tstzrange(greatest(w.starts_at,v_day_start),least(w.ends_at,v_day_end),'[)')
      from private.instructor_duty_windows(p_instructor_id,v_day_start,v_day_end,v_now,p_exclude_booking_id) w
      where least(w.ends_at,v_day_end)>greatest(w.starts_at,v_day_start)
    ), merged as (
      select range_agg(period) as periods from intervals
    )
    select coalesce(sum(extract(epoch from (upper(period)-lower(period)))/3600.0),0)
    into v_accumulated_hours
    from merged cross join lateral unnest(periods) as period;
  else
    v_accumulated_hours := v_duty_hours;
  end if;


  select coalesce(sum(
    extract(epoch from (least(b.end_time, v_day_end) - greatest(b.start_time, v_day_start))) / 3600.0
  ), 0)
  into v_booked_hours
  from public.bookings b
  where b.instructor_id = p_instructor_id
    and b.id is distinct from p_exclude_booking_id
    and b.deleted_at is null
    and b.status not in ('cancelled', 'no-show')
    and coalesce(b.has_conflict, false) is false
    and b.start_time < v_day_end
    and b.end_time > v_day_start;

  v_booked_hours := v_booked_hours + extract(epoch from (p_end - p_start)) / 3600.0;

  if coalesce(v_rules.fatigue_include_supervision, true) then
    select v_booked_hours + coalesce(sum(
      extract(epoch from (least(b.end_time, v_day_end) - greatest(b.start_time, v_day_start))) / 3600.0
    ), 0)
    into v_booked_hours
    from public.bookings b
    where b.supervising_instructor_id = p_instructor_id
      and b.id is distinct from p_exclude_booking_id
      and b.deleted_at is null
      and b.status not in ('cancelled', 'no-show')
      and b.supervision_status in ('assigned', 'acknowledged')
      and b.start_time < v_day_end
      and b.end_time > v_day_start;
  end if;

  v_effective_limit := least(
    public.casa_appendix_6_fdp_limit_hours(v_forecast_start),
    coalesce(
      nullif(v_rules.fatigue_max_duty_hours_per_day, 0),
      public.casa_appendix_6_fdp_limit_hours(v_forecast_start)
    )
  );

  if v_duty_hours > v_effective_limit then
    v_codes := array_append(v_codes, 'MAX_DAILY_DUTY');
    v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
      'code', 'MAX_DAILY_DUTY',
      'severity', 'warning',
      'message', format(
        'Forecast duty is %s hours, above the %s hour limit for this start time.',
        round(v_duty_hours, 1),
        round(v_effective_limit, 1)
      )
    ));
  end if;

  if v_booked_hours > coalesce(v_rules.fatigue_max_flight_hours_per_day, 7) then
    v_codes := array_append(v_codes, 'MAX_DAILY_BOOKED_FLIGHT');
    v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
      'code', 'MAX_DAILY_BOOKED_FLIGHT',
      'severity', 'warning',
      'message', format(
        'Instructor bookings total %s hours for the day, above the %s hour daily flight/supervision control.',
        round(v_booked_hours, 1),
        coalesce(v_rules.fatigue_max_flight_hours_per_day, 7)
      )
    ));
  end if;

  -- Appendix 6 uses a start-time-based FDP table. It does not impose the
  -- Appendix 1 rule that an FDP must finish by 01:00 on the following day.

  select max(w.ends_at)
  into v_previous_end
  from private.instructor_duty_windows(
    p_instructor_id,
    v_forecast_start - interval '30 days',
    v_day_start,
    v_now,
    null
  ) w
  where w.duty_date < v_candidate_date
    and w.ends_at <= v_forecast_start;

  if v_previous_end is not null then
    v_rest_hours := extract(epoch from (v_forecast_start - v_previous_end)) / 3600.0;
    if v_rest_hours < v_min_rest then
      v_codes := array_append(v_codes, 'MINIMUM_REST');
      v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
        'code', 'MINIMUM_REST',
        'severity', 'warning',
        'message', format(
          'Only %s hours rest follows the previous recorded duty; the configured minimum is %s hours.',
          round(v_rest_hours, 1),
          round(v_min_rest, 1)
        )
      ));
    end if;
  end if;

  select coalesce(sum(
    extract(epoch from (
      least(w.ends_at, v_day_start)
      - greatest(w.starts_at, p_end - interval '7 days')
    )) / 3600.0
  ), 0)
  into v_rolling_7
  from private.instructor_duty_windows(
    p_instructor_id,
    p_end - interval '7 days',
    v_day_start,
    v_now,
    null
  ) w
  where w.ends_at > p_end - interval '7 days';

  v_rolling_7 := v_rolling_7 + v_accumulated_hours;

  select coalesce(sum(
    extract(epoch from (
      least(w.ends_at, v_day_start)
      - greatest(w.starts_at, p_end - interval '14 days')
    )) / 3600.0
  ), 0)
  into v_rolling_14
  from private.instructor_duty_windows(
    p_instructor_id,
    p_end - interval '14 days',
    v_day_start,
    v_now,
    null
  ) w
  where w.ends_at > p_end - interval '14 days';

  v_rolling_14 := v_rolling_14 + v_accumulated_hours;

  select coalesce(sum(d.flight_minutes), 0) / 60.0
  into v_rolling_28_flight
  from public.duty_periods d
  where d.instructor_id = p_instructor_id
    and d.status in ('active', 'completed')
    and d.duty_date between v_candidate_date - 27 and v_candidate_date;

  select coalesce(sum(d.flight_minutes), 0) / 60.0
  into v_rolling_365_flight
  from public.duty_periods d
  where d.instructor_id = p_instructor_id
    and d.status in ('active', 'completed')
    and d.duty_date between v_candidate_date - 364 and v_candidate_date;

  if v_rolling_7 > 60 then
    v_codes := array_append(v_codes, 'ROLLING_7_DUTY');
    v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
      'code', 'ROLLING_7_DUTY',
      'severity', 'warning',
      'message', format(
        'Recorded and forecast duty reaches %s hours in 7 days (60 hour planning limit).',
        round(v_rolling_7, 1)
      )
    ));
  end if;

  if v_rolling_14 > 100 then
    v_codes := array_append(v_codes, 'ROLLING_14_DUTY');
    v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
      'code', 'ROLLING_14_DUTY',
      'severity', 'warning',
      'message', format(
        'Recorded and forecast duty reaches %s hours in 14 days (100 hour planning limit).',
        round(v_rolling_14, 1)
      )
    ));
  end if;

  if v_rolling_28_flight > 100 then
    v_codes := array_append(v_codes, 'ROLLING_28_FLIGHT');
    v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
      'code', 'ROLLING_28_FLIGHT',
      'severity', 'warning',
      'message', format('Recorded flight time is %s hours in 28 days.', round(v_rolling_28_flight, 1))
    ));
  end if;

  if v_rolling_365_flight > 1000 then
    v_codes := array_append(v_codes, 'ROLLING_365_FLIGHT');
    v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
      'code', 'ROLLING_365_FLIGHT',
      'severity', 'warning',
      'message', format('Recorded flight time is %s hours in 365 days.', round(v_rolling_365_flight, 1))
    ));
  end if;

  select count(distinct w.duty_date)
  into v_late_count
  from private.instructor_duty_windows(
    p_instructor_id,
    v_day_start - interval '6 days',
    v_day_start,
    v_now,
    null
  ) w
  where w.duty_date between v_candidate_date - 6 and v_candidate_date - 1
    and (w.ends_at at time zone 'Australia/Sydney')::time >= v_late_finish_time;

  if (v_forecast_end at time zone 'Australia/Sydney')::time >= v_late_finish_time then
    v_late_count := v_late_count + 1;
  end if;

  if v_late_count > coalesce(v_rules.fatigue_max_late_finishes_7_days, 3) then
    v_codes := array_append(v_codes, 'LATE_FINISH_FREQUENCY');
    v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
      'code', 'LATE_FINISH_FREQUENCY',
      'severity', 'warning',
      'message', format('This would be late finish number %s in the rolling 7-day period.', v_late_count)
    ));
  end if;

  if (v_forecast_start at time zone 'Australia/Sydney')::time < v_early_start_time
     and exists (
       select 1
       from private.instructor_duty_windows(
         p_instructor_id,
         v_day_start - interval '1 day',
         v_day_start,
         v_now,
         null
       ) w
       where w.duty_date = v_candidate_date - 1
         and (w.ends_at at time zone 'Australia/Sydney')::time >= v_late_finish_time
     )
  then
    v_codes := array_append(v_codes, 'EARLY_AFTER_LATE');
    v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
      'code', 'EARLY_AFTER_LATE',
      'severity', 'warning',
      'message', 'An early start follows a late finish in the adjacent duty window.'
    ));
  end if;

  with duty_windows as (
    select w.starts_at, w.ends_at
    from private.instructor_duty_windows(
      p_instructor_id,
      p_end - interval '7 days',
      v_day_start,
      v_now,
      null
    ) w

    union all

    select v_forecast_start, v_forecast_end
  ), relevant_windows as (
    select starts_at, ends_at
    from duty_windows
    where ends_at > p_end - interval '7 days'
      and starts_at < p_end
  ), ordered as (
    select starts_at, ends_at, lag(ends_at) over (order by starts_at) as previous_end
    from relevant_windows
  ), gaps as (
    select extract(epoch from (starts_at - previous_end)) / 3600.0 as gap_hours
    from ordered
    where previous_end is not null

    union all

    select extract(epoch from (min(starts_at) - (p_end - interval '7 days'))) / 3600.0
    from relevant_windows

    union all

    select extract(epoch from (p_end - max(ends_at))) / 3600.0
    from relevant_windows
  )
  select coalesce(max(gap_hours), 168) >= 36, coalesce(max(gap_hours), 168)
  into v_has_36_hour_gap, v_max_gap
  from gaps;

  if not v_has_36_hour_gap then
    v_codes := array_append(v_codes, 'NO_36_HOUR_BREAK');
    v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
      'code', 'NO_36_HOUR_BREAK',
      'severity', 'warning',
      'message', 'No 36-hour off-duty gap remains in the rolling 7-day recorded-duty window.'
    ));
  end if;

  select 28 - (count(distinct w.duty_date) + 1)
  into v_off_days
  from private.instructor_duty_windows(
    p_instructor_id,
    v_day_start - interval '27 days',
    v_day_start,
    v_now,
    null
  ) w;

  if v_off_days < 6 then
    v_codes := array_append(v_codes, 'MINIMUM_DAYS_OFF');
    v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
      'code', 'MINIMUM_DAYS_OFF',
      'severity', 'warning',
      'message', format(
        'Only %s off-duty days remain in the rolling 28-day recorded-duty window.',
        greatest(v_off_days, 0)
      )
    ));
  end if;

  select min(coalesce(d.actual_start, d.planned_start))
  into v_open_duty_start
  from public.duty_periods d
  where d.instructor_id = p_instructor_id
    and d.status = 'active'
    and coalesce(d.entry_source, 'manual') in ('manual', 'mobile')
    and coalesce(d.actual_start, d.planned_start) < v_day_start;


  -- Explanations use the same values and thresholds as the decisions above.
  -- All wall-clock times are explicitly in the club timezone (including DST).
  select coalesce(name, 'Instructor') into v_person from public.users where id=p_instructor_id;
  v_context := format(' %s: assessed duty window %s to %s (Australia/Sydney). %s%s',
    coalesce(v_person,'Instructor'),
    to_char(v_forecast_start at time zone 'Australia/Sydney','DD Mon YYYY HH24:MI'),
    to_char(v_forecast_end at time zone 'Australia/Sydney','DD Mon YYYY HH24:MI'),
    case when p_window_includes_preparation then 'The proposed supervision window already includes briefing/debriefing coverage; no extra 30-minute allowance is added.'
      when v_has_recorded_duty then 'The forecast combines duty-clock records with the proposed booking; no extra 30-minute allowance is added to the proposal.'
      else 'No duty-clock record covers this day: the proposal includes 30 minutes before and after the booking.' end,
    case when v_open_duty_start is not null then format(' An earlier duty period is still open, starting %s and counted through %s. Check whether a finish time is missing.',
      to_char(v_open_duty_start at time zone 'Australia/Sydney','DD Mon YYYY HH24:MI'),
      to_char(v_now at time zone 'Australia/Sydney','DD Mon YYYY HH24:MI')) else '' end);
  select coalesce(jsonb_agg(w || jsonb_build_object('message',
    (case w->>'code'
      when 'MAX_DAILY_DUTY' then format('Daily duty span is %s hours; the applicable limit is %s hours, exceeded by %s hours. This counts elapsed time from the first duty start to the last finish, including gaps between flights. The limit is the lower of the configured daily cap (%s hours) and the start-time-based limit (%s hours).',
        round(v_duty_hours,2),round(v_effective_limit,2),round(v_duty_hours-v_effective_limit,2),
        coalesce(nullif(v_rules.fatigue_max_duty_hours_per_day,0),public.casa_appendix_6_fdp_limit_hours(v_forecast_start)),
        public.casa_appendix_6_fdp_limit_hours(v_forecast_start))
      when 'MAX_DAILY_BOOKED_FLIGHT' then format('Booked instructor activity on %s totals %s hours against the configured %s-hour limit (%s hours over). This includes the proposed booking%s; it is booked activity, not recorded airborne time.',
        v_candidate_date,round(v_booked_hours,2),coalesce(v_rules.fatigue_max_flight_hours_per_day,7),
        round(v_booked_hours-coalesce(v_rules.fatigue_max_flight_hours_per_day,7),2),
        case when coalesce(v_rules.fatigue_include_supervision,true) then ' and assigned supervision' else '; assigned supervision is excluded by the current setting' end)
      when 'MINIMUM_REST' then format('Rest between the previous duty finish (%s) and this duty start (%s) is %s hours. The configured minimum is %s hours: %s hours short. Times are Australia/Sydney.',
        to_char(v_previous_end at time zone 'Australia/Sydney','DD Mon YYYY HH24:MI'),
        to_char(v_forecast_start at time zone 'Australia/Sydney','DD Mon YYYY HH24:MI'),
        round(v_rest_hours,2),v_min_rest,round(v_min_rest-v_rest_hours,2))
      when 'ROLLING_7_DUTY' then format('Recorded/estimated prior duty plus this forecast totals %s hours against the 60-hour rolling 7-day planning limit (%s hours over). The lookback begins %s; recorded/proposed sessions contribute %s hours (clocked-off gaps excluded).',
        round(v_rolling_7,2),round(v_rolling_7-60,2),to_char((p_end-interval '7 days') at time zone 'Australia/Sydney','DD Mon YYYY HH24:MI'),round(v_accumulated_hours,2))
      when 'ROLLING_14_DUTY' then format('Recorded/estimated prior duty plus this forecast totals %s hours against the 100-hour rolling 14-day planning limit (%s hours over). The lookback begins %s; recorded/proposed sessions contribute %s hours (clocked-off gaps excluded).',
        round(v_rolling_14,2),round(v_rolling_14-100,2),to_char((p_end-interval '14 days') at time zone 'Australia/Sydney','DD Mon YYYY HH24:MI'),round(v_accumulated_hours,2))
      when 'ROLLING_28_FLIGHT' then format('Recorded flight time from %s to %s totals %s hours against the 100-hour limit (%s hours over). This uses flight minutes in active/completed duty records; the proposed flight duration is not added to this total.',
        v_candidate_date-27,v_candidate_date,round(v_rolling_28_flight,2),round(v_rolling_28_flight-100,2))
      when 'ROLLING_365_FLIGHT' then format('Recorded flight time from %s to %s totals %s hours against the 1,000-hour limit (%s hours over). This uses flight minutes in active/completed duty records; the proposed flight duration is not added to this total.',
        v_candidate_date-364,v_candidate_date,round(v_rolling_365_flight,2),round(v_rolling_365_flight-1000,2))
      when 'LATE_FINISH_FREQUENCY' then format('This is late finish number %s between %s and %s; the configured maximum is %s. A late finish is at or after %s local time. This forecast finishes at %s.',
        v_late_count,v_candidate_date-6,v_candidate_date,coalesce(v_rules.fatigue_max_late_finishes_7_days,3),
        to_char(v_late_finish_time,'HH24:MI'),to_char(v_forecast_end at time zone 'Australia/Sydney','DD Mon YYYY HH24:MI'))
      when 'EARLY_AFTER_LATE' then format('This duty starts at %s, before the configured early-start threshold of %s. The preceding day (%s) contains a duty finishing at or after the configured late-finish threshold of %s.',
        to_char(v_forecast_start at time zone 'Australia/Sydney','DD Mon YYYY HH24:MI'),to_char(v_early_start_time,'HH24:MI'),
        v_candidate_date-1,to_char(v_late_finish_time,'HH24:MI'))
      when 'NO_36_HOUR_BREAK' then format('The longest calculated off-duty gap in the 7-day window %s to %s is %s hours. At least one 36-hour uninterrupted gap is required (%s hours short). The calculation includes this proposed duty window.',
        to_char((p_end-interval '7 days') at time zone 'Australia/Sydney','DD Mon YYYY HH24:MI'),
        to_char(p_end at time zone 'Australia/Sydney','DD Mon YYYY HH24:MI'),round(v_max_gap,2),round(36-v_max_gap,2))
      when 'MINIMUM_DAYS_OFF' then format('There are %s off-duty days in the 28-day window %s to %s, against a minimum of 6 (%s days short). The proposed duty counts today as a working day.',
        greatest(v_off_days,0),v_candidate_date-27,v_candidate_date,6-greatest(v_off_days,0))
      else w->>'message'
    end) || v_context) order by ordinal), '[]'::jsonb)
  into v_warnings from jsonb_array_elements(v_warnings) with ordinality as warning(w,ordinal);

  return jsonb_build_object(
    'result', case when jsonb_array_length(v_warnings) > 0 then 'warning' else 'clear' end,
    'warnings', v_warnings,
    'ruleCodes', to_jsonb(v_codes),
    'forecastStart', v_forecast_start,
    'forecastEnd', v_forecast_end,
    'forecastDutyHours', round(v_duty_hours, 2),
    'forecastAccumulatedDutyHours', round(v_accumulated_hours, 2),
    'forecastBookedHours', round(v_booked_hours, 2),
    'effectiveDailyLimitHours', v_effective_limit,
    'previousRecordedDutyEnd', v_previous_end,
    'rolling7DutyHours', round(v_rolling_7, 2),
    'rolling14DutyHours', round(v_rolling_14, 2),
    'rolling28FlightHours', round(v_rolling_28_flight, 2),
    'rolling365FlightHours', round(v_rolling_365_flight, 2),
    'openPriorDutyStart', v_open_duty_start,
    'openPriorDutyCountedThrough', case when v_open_duty_start is null then null else v_now end,
    'dutyTimeSource', case when v_has_recorded_duty or p_window_includes_preparation then 'duty-clock' else 'booking-fallback-30-minutes' end,
    'dataSource', 'duty-clock-with-booking-fallback',
    'engineVersion', 'duty-v4-session-intervals'
  );
end;
$function$;

