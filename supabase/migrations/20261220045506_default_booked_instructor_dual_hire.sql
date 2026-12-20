-- Hourly hire follows the booked instructor. Leave the logged solo and dual
-- hours intact for the logbook and leave previously saved charges intact.
do $$
declare
  scoped text := pg_get_functiondef('private.prepare_scoped_flight_billing()'::regprocedure);
  shared text := pg_get_functiondef('private.guard_shared_flight_charge()'::regprocedure);
  scoped_hours constant text := 'dual_hours:=greatest(0,coalesce(new.dual_time,0)); solo_hours:=greatest(0,coalesce(new.solo_time,0));';
  scoped_rate constant text := $old$when dual_hours+solo_hours>0 and abs(dual_hours+solo_hours-new.flight_duration)<=0.051 then rate.dual_rate*dual_hours+rate.solo_rate*solo_hours
  else (case when new.instructor_id is null then rate.solo_rate else rate.dual_rate end)*new.flight_duration$old$;
  shared_rate constant text := $old$when abs(coalesce(new.dual_time, 0) + coalesce(new.solo_time, 0) - new.flight_duration) <= 0.051 then
      rate.dual_rate * coalesce(new.dual_time, 0) + rate.solo_rate * coalesce(new.solo_time, 0)
    else (case when new.instructor_id is null then rate.solo_rate else rate.dual_rate end) * new.flight_duration$old$;
  hourly_rate constant text := $new$else (case
      when new.external_instructor_name is null and (
        new.instructor_id is not null or exists (
          select 1 from public.bookings b where b.id = new.booking_id and b.instructor_id is not null
        )
      ) then rate.dual_rate else rate.solo_rate
    end) * new.flight_duration$new$;
begin
  if position(' dual_hours numeric; solo_hours numeric;' in scoped) = 0
     or position(scoped_hours in scoped) = 0
     or position(scoped_rate in scoped) = 0
     or position(shared_rate in shared) = 0 then
    raise exception 'The flight pricing functions changed. Review the hourly rate migration.';
  end if;

  scoped := replace(scoped, ' dual_hours numeric; solo_hours numeric;', '');
  scoped := replace(scoped, scoped_hours, '');
  execute replace(scoped, scoped_rate, hourly_rate);
  execute replace(shared, shared_rate, hourly_rate);
end
$$;

select private.assert_function_permission_manifest();
