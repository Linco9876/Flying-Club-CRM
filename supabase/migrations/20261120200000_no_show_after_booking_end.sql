create function private.enforce_no_show_after_booking_end()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare is_no_show boolean; scheduled_end timestamptz;
begin
  is_no_show := new.status='no-show' or new.cancellation_fee_type='no_show'
    or ((new.deleted_at is not null or new.status in ('cancelled','no-show')) and exists (
      select 1 from booking_cancellation_reasons where id=new.cancellation_reason_id and fee_type='no_show'));
  if not coalesce(is_no_show,false) then return new; end if;
  scheduled_end:=new.end_time;
  if tg_op='UPDATE' then
    -- Moving the end time backwards in the same write cannot bypass the rule.
    scheduled_end:=greatest(old.end_time,new.end_time);
  end if;
  if scheduled_end is null or scheduled_end>clock_timestamp() then
    raise exception 'A booking can only be marked as a no-show after its scheduled end time (%). For a series, every affected booking must have ended.',
      coalesce(to_char(scheduled_end at time zone 'Australia/Sydney','DD Mon YYYY HH24:MI'),'not recorded')
      using errcode='22023';
  end if;
  return new;
end $$;

create trigger zzz_enforce_no_show_after_booking_end
before insert or update on public.bookings for each row
execute function private.enforce_no_show_after_booking_end();
revoke all on function private.enforce_no_show_after_booking_end() from public,anon,authenticated;

-- The fee preview must give the same answer as the final cancellation write.
do $$ declare definition text; begin
  select pg_get_functiondef('private.calculate_booking_cancellation_fee(public.bookings,public.booking_cancellation_reasons,timestamptz)'::regprocedure) into definition;
  definition:=replace(definition,'  select * into rules from booking_rules_settings',
    '  if r.fee_type=''no_show'' and (b.end_time is null or b.end_time>assessed_at) then
    raise exception ''A booking can only be marked as a no-show after its scheduled end time.'' using errcode=''22023'';
  end if;
  select * into rules from booking_rules_settings');
  execute definition;
end $$;
