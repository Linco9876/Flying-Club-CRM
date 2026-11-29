alter table public.booking_cancellation_reasons
  add column fee_calculation text not null default 'fixed' check(fee_calculation in ('fixed','percentage')),
  add column fee_percentage numeric not null default 0 check(fee_percentage between 0 and 100);
alter table public.bookings add column cancellation_fee_calculation jsonb;

create function private.calculate_booking_cancellation_fee(b public.bookings, r public.booking_cancellation_reasons, assessed_at timestamptz)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare rules booking_rules_settings; rate aircraft_rates; ft flight_types;
  hours numeric; unit_rate numeric; basis text; base numeric; amount numeric; notice integer;
begin
  select * into rules from booking_rules_settings order by updated_at desc nulls last limit 1;
  notice:=case when b.instructor_id is not null then rules.instructor_cancellation_notice_hours else rules.private_cancellation_notice_hours end;
  if not coalesce(rules.enforce_cancellation_notice,false) or b.start_time >= assessed_at+make_interval(hours=>coalesce(notice,0)) or r.fee_type='none' then
    return jsonb_build_object('amount',0,'feeType','none','method',r.fee_calculation,'basis','No fee applies','noticeHours',notice,'assessedAt',assessed_at);
  end if;
  if not r.is_active then raise exception 'This cancellation reason is no longer active.'; end if;
  hours:=extract(epoch from b.end_time-b.start_time)/3600;
  if r.fee_calculation='fixed' then
    return jsonb_build_object('amount',r.fee_amount,'feeType',r.fee_type,'method','fixed','basis','Fixed cancellation fee','reason',r.name,'noticeHours',notice,'assessedAt',assessed_at);
  end if;
  if hours is null or hours<=0 then raise exception 'The booking needs a valid duration before its percentage fee can be calculated.'; end if;
  select * into ft from flight_types where id=b.flight_type_id;
  if not found and b.flight_type_id is null then
    select * into ft from flight_types where lower(trim(name))=lower(trim(b.payment_type));
  end if;
  if ft.id is null then raise exception 'No matching payment type is set for this booking. Staff must correct its pricing or use a fixed-fee reason.'; end if;
  if coalesce(b.booking_kind,'flight')='ground' then
    unit_rate:=ft.ground_session_hourly_rate; basis:='Ground instruction';
    if not coalesce(ft.ground_session_enabled,false) then unit_rate:=null; end if;
    base:=unit_rate*hours;
  else
    select * into rate from aircraft_rates where aircraft_id=b.aircraft_id and flight_type_id=ft.id;
    if rate.id is null or rate.charge_type in ('not_used','per_pax') then
      raise exception 'This booking has no supported cancellation rate. Staff must configure its aircraft rate or use a fixed-fee reason.';
    end if;
    basis:=case when b.instructor_id is not null then 'Instructor component (dual minus solo)' else 'Solo aircraft hire' end;
    unit_rate:=case when rate.charge_type='free' then 0 when b.instructor_id is not null then rate.dual_rate-rate.solo_rate else rate.solo_rate end;
    base:=unit_rate*case when rate.charge_type='flat' then 1 else hours end;
  end if;
  if unit_rate is null or unit_rate<0 then raise exception 'The configured cancellation rate is missing or invalid. Staff must correct the rate or use a fixed-fee reason.'; end if;
  amount:=round(base*r.fee_percentage/100,2);
  return jsonb_build_object('amount',amount,'feeType',r.fee_type,'method','percentage','percentage',r.fee_percentage,
    'basis',basis,'durationHours',hours,'unitRate',unit_rate,'chargeType',coalesce(rate.charge_type,'hourly'),
    'baseAmount',base,'rateId',rate.id,'flightTypeId',ft.id,'paymentType',ft.name,'reason',r.name,
    'noticeHours',notice,'assessedAt',assessed_at,'bookingStart',b.start_time,'bookingEnd',b.end_time);
end $$;

create function public.quote_booking_cancellation_fee(p_booking_id uuid,p_reason_id uuid)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare b bookings; r booking_cancellation_reasons;
begin
  select * into b from bookings where id=p_booking_id;
  if not found or not public.current_user_has_full_portal_access() or not
    (public.current_user_has_staff_role() or b.student_id=auth.uid()) then
    raise exception 'You cannot view cancellation charges for this booking.' using errcode='42501';
  end if;
  select * into r from booking_cancellation_reasons where id=p_reason_id and is_active;
  if not found then raise exception 'Choose an active cancellation reason.'; end if;
  return private.calculate_booking_cancellation_fee(b,r,clock_timestamp());
end $$;

create function private.capture_booking_cancellation_fee()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare r booking_cancellation_reasons; quote jsonb;
begin
  if old.deleted_at is null and old.status not in ('cancelled','no-show','completed')
    and (new.deleted_at is not null or new.status in ('cancelled','no-show'))
    and new.cancellation_reason_id is not null then
    select * into r from booking_cancellation_reasons where id=new.cancellation_reason_id and is_active;
    if not found then raise exception 'Choose an active cancellation reason.'; end if;
    quote:=private.calculate_booking_cancellation_fee(old,r,clock_timestamp());
    new.cancellation_fee_amount:=(quote->>'amount')::numeric;
    new.cancellation_fee_type:=quote->>'feeType';
    new.cancellation_reason_name:=r.name;
    new.cancellation_fee_calculation:=quote;
  end if;
  return new;
end $$;
create trigger capture_booking_cancellation_fee before update on public.bookings
for each row execute function private.capture_booking_cancellation_fee();

revoke all on function private.calculate_booking_cancellation_fee(public.bookings,public.booking_cancellation_reasons,timestamptz) from public,anon,authenticated;
revoke all on function private.capture_booking_cancellation_fee() from public,anon,authenticated;
revoke all on function public.quote_booking_cancellation_fee(uuid,uuid) from public,anon;
grant execute on function public.quote_booking_cancellation_fee(uuid,uuid) to authenticated;
