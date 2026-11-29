begin;
do $$
declare v_id uuid; v_hourly record; v_cost numeric;
begin
 select id into strict v_id from ground_session_logs where booking_id='e83a9bec-ed50-497e-8ca4-b54370e3837e' for update;
 update ground_session_logs set financial_capture_suppressed=false,duration_hours=2.1 where id=v_id;
 select calculated_cost into v_cost from ground_session_logs where id=v_id;
 if v_cost <> 140 then raise exception 'Exam fixed charge incorrect: %',v_cost; end if;
 select r.description_option_id,r.flight_type_id,r.hourly_rate into v_hourly from ground_session_rates r
 join ground_session_description_options d on d.id=r.description_option_id join flight_types f on f.id=r.flight_type_id
 where d.active and d.pricing_mode='flight_type_hourly' and r.enabled and r.hourly_rate>0 and f.active limit 1;
 if not found then raise exception 'No active hourly ground rates configured'; end if;
 update ground_session_logs set description_option_id=v_hourly.description_option_id,flight_type_id=v_hourly.flight_type_id,duration_hours=1.1 where id=v_id;
 select calculated_cost into v_cost from ground_session_logs where id=v_id;
 if v_cost <> round(v_hourly.hourly_rate*1.25,2) then raise exception 'Hourly rounding incorrect'; end if;
 begin
 update ground_session_logs set flight_type_id=null where id=v_id;
 raise exception 'Missing hourly payment type accepted';
 exception when others then if sqlerrm='Missing hourly payment type accepted' then raise; end if; end;
 update ground_session_logs set financial_capture_suppressed=true,duration_hours=1 where id=v_id;
 if exists(select 1 from ground_session_logs where id=v_id and (calculated_cost is not null or payment_status is not null)) then raise exception 'Billing-off capture failed'; end if;
end $$;
rollback;
select 'PASS: fixed exam 140; hourly quarter-hour rounding; missing rate selection rejected; billing-off suppression; all changes rolled back' result;
