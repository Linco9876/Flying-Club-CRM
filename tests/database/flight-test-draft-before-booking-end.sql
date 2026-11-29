begin;
-- Use transaction-only copies; do not submit assessments or send notifications.
create temp table test_review_links as select * from flight_review_records where false;
create trigger prepare_test_link before insert on test_review_links
for each row execute function private.prepare_rpc_review();
alter table test_review_links enable always trigger prepare_test_link;
set local session_replication_role=replica;
do $$
declare r flight_review_records; f flight_logs; kind text; scenario text; blocked boolean;
begin
 select * into strict r from flight_review_records where status='draft' and review_type='raaus_cross_country_flight_test' limit 1;
 select * into strict f from flight_logs where student_id=r.candidate_id and coalesce(dual_time,0)+coalesce(solo_time,0)>0 order by start_time desc limit 1;
 r.flight_log_id:=f.id; r.status:='draft'; r.retest_of_id:=null; r.retest_root_id:=null;
 foreach kind in array array['raaus_rpc_flight_test','raaus_cross_country_flight_test'] loop
  r.review_type:=kind;
  foreach scenario in array array['logged_before_booking_end','future_start','zero_hours','wrong_candidate','invalid_range'] loop
   update flight_logs set start_time=now()-interval '1 hour',end_time=now()+interval '2 hours',dual_time=0.7,solo_time=0,flight_duration=0.7,duration=0.7 where id=f.id;
   if scenario='future_start' then update flight_logs set start_time=now()+interval '1 hour' where id=f.id; end if;
   if scenario='zero_hours' then update flight_logs set dual_time=0,flight_duration=0,duration=0 where id=f.id; end if;
   if scenario='invalid_range' then update flight_logs set end_time=start_time where id=f.id; end if;
   r.candidate_id:=case when scenario='wrong_candidate' then gen_random_uuid() else f.student_id end;
   blocked:=false;
   begin insert into test_review_links select r.*; exception when raise_exception then blocked:=true; end;
   if blocked is distinct from (scenario<>'logged_before_booking_end') then raise exception 'Unexpected outcome: % % blocked=%',kind,scenario,blocked; end if;
  end loop;
 end loop;
end $$;
select 'PASS: both RAAus test types accept logged flights before slot ends; future starts, zero hours, wrong candidates and invalid ranges remain blocked' result;
rollback;
