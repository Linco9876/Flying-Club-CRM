begin;
do $test$
declare
 v_id uuid;
 v_count int;
 v_before int;
 v_break_id uuid;
begin
 select d.id into strict v_id from duty_periods d
 where d.status='completed' and not exists
 (select 1 from duty_periods a where a.instructor_id=d.instructor_id and a.status='active')
 limit 1 for update;
 update duty_periods set status='active',actual_start=now()-interval '12 hours'+interval '1 second',
 actual_end=null,planned_end=null,entry_source='mobile',auto_closed_at_limit=false,
 amendment_reason='Transactional automatic closure regression test' where id=v_id;
 perform private.close_overdue_duty_clock_sessions();
 if (select status <> 'active' from duty_periods where id=v_id) then raise exception 'Closed before twelve hours'; end if;
 update duty_periods set actual_start=now()-interval '12 hours' where id=v_id;
 insert into duty_break_sessions(duty_period_id,instructor_id,started_at)
 select id,instructor_id,actual_start+interval '6 hours' from duty_periods where id=v_id returning id into v_break_id;
 perform private.close_overdue_duty_clock_sessions();
 if not exists(select 1 from duty_break_sessions b join duty_periods d on d.id=b.duty_period_id
 where b.id=v_break_id and b.ended_at=d.actual_end) then raise exception 'Break timer remained open'; end if;
 if not exists(select 1 from duty_clock_events where metadata->>'breakSessionId'=v_break_id::text
 and metadata->>'autoClosed'='true' and metadata->>'confirmedRest'='false') then raise exception 'Assumed break audit missing'; end if;
 if not exists(select 1 from duty_periods where id=v_id and status='completed'
 and auto_closed_at_limit and actual_end=actual_start+interval '12 hours') then raise exception 'Exact boundary failed'; end if;
 select count(*) into v_before from operations_audit_events where entity_id=v_id;
 perform private.close_overdue_duty_clock_sessions();
 if (select count(*) from operations_audit_events where entity_id=v_id) <> v_before then raise exception 'Repeated run mutated completed record'; end if;
 begin
 update duty_periods set actual_end=actual_start+interval '8 hours',amendment_reason='' where id=v_id;
 raise exception 'Missing reason incorrectly accepted';
 exception when raise_exception then
 if sqlerrm='Missing reason incorrectly accepted' then raise; end if;
 end;
 update duty_periods set actual_end=actual_start+interval '8 hours',
 amendment_reason='Corrected forgotten clock-out using actual finish time' where id=v_id;
 if not exists(select 1 from operations_audit_events where entity_id=v_id
 and (before_data->>'actual_end')::timestamptz=(after_data->>'actual_start')::timestamptz+interval '12 hours'
 and (after_data->>'actual_end')::timestamptz=(after_data->>'actual_start')::timestamptz+interval '8 hours')
 then raise exception 'Correction audit missing'; end if;
 update duty_periods set status='active',actual_start=now()-interval '60 days',actual_end=null,entry_source='manual' where id=v_id;
 perform private.close_overdue_duty_clock_sessions();
 if not exists(select 1 from duty_periods where id=v_id and actual_end=actual_start+interval '12 hours')
 then raise exception 'Missed scheduler catchup failed'; end if;
 if has_function_privilege('authenticated','private.close_overdue_duty_clock_sessions()','execute')
 or has_function_privilege('anon','private.close_overdue_duty_clock_sessions()','execute')
 then raise exception 'Worker exposed to clients'; end if;
end $test$;
rollback;
select 'PASS: boundary, catchup, idempotency, correction reason, audit, worker permissions; test changes rolled back' result;
