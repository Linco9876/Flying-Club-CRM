alter table public.booking_rules_settings
  add column instructor_cancellation_notice_hours integer,
  add column private_cancellation_notice_hours integer;
update public.booking_rules_settings set
  instructor_cancellation_notice_hours=cancellation_notice_hours,
  private_cancellation_notice_hours=cancellation_notice_hours;
alter table public.booking_rules_settings
  alter column instructor_cancellation_notice_hours set default 24,
  alter column instructor_cancellation_notice_hours set not null,
  alter column private_cancellation_notice_hours set default 24,
  alter column private_cancellation_notice_hours set not null,
  add constraint instructor_cancellation_notice_range check(instructor_cancellation_notice_hours between 0 and 72),
  add constraint private_cancellation_notice_range check(private_cancellation_notice_hours between 0 and 72);

create function private.booking_cancellation_notice_hours(p_instructor_id uuid)
returns integer language sql stable security definer set search_path=public,pg_temp as $$
  select coalesce((select case when p_instructor_id is not null
    then instructor_cancellation_notice_hours else private_cancellation_notice_hours end
    from public.booking_rules_settings order by updated_at desc nulls last limit 1),0);
$$;
revoke all on function private.booking_cancellation_notice_hours(uuid) from public,anon,authenticated;

-- A recurring series can contain both solo and instructional bookings: assess
-- each occurrence separately for its reason requirement and fee outcome.
do $$
declare definition text;
begin
  select pg_get_functiondef('public.cancel_recurring_booking_series_from_occurrence(uuid,uuid,text)'::regprocedure) into definition;
  if position('booking.start_time < v_notice_cutoff' in definition)=0 then
    raise exception 'Recurring cancellation function changed; review before applying';
  end if;
  definition:=replace(definition,'booking.start_time < v_notice_cutoff',
    'booking.start_time < v_cancelled_at + make_interval(hours => private.booking_cancellation_notice_hours(booking.instructor_id))');
  definition:=replace(definition,
    'raise exception ''Select a cancellation reason because at least one booking is within % hours of departure'', v_notice_hours',
    'raise exception ''Select a cancellation reason because at least one booking is inside its cancellation notice period''');
  execute definition;
end $$;
