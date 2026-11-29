begin;
select set_config('request.jwt.claim.sub','6234396e-32da-47c0-a425-94739560b2e2',true);
select set_config('request.jwt.claims','{"sub":"6234396e-32da-47c0-a425-94739560b2e2","role":"authenticated","aal":"aal2"}',true);
do $$
declare v_record_id uuid := '46bf9c85-f13d-44bb-bc68-0105599623c9'; token text:=encode(gen_random_bytes(32),'hex'); result jsonb;
begin
 if (select status from public.instructor_compliance_records where id=v_record_id)='draft' then
 result:=public.prepare_instructor_acknowledgement(v_record_id,encode(digest(token,'sha256'),'hex'));
 if result->>'skipped'<>'true' then raise exception 'Draft must not send'; end if;
 end if;
 update public.instructor_compliance_records r set status='completed',flight_log_id=f.id,booking_id=f.booking_id,
 flight_minutes=round((f.dual_time+f.solo_time)*60)
 from public.flight_logs f where r.id=v_record_id and f.id='dd953211-79e4-41ea-a9f8-cdecce163d7c';
 if not exists(select 1 from public.instructor_acknowledgement_outbox where instructor_acknowledgement_outbox.record_id=v_record_id) then raise exception 'Missing queued email'; end if;
 result:=public.prepare_instructor_acknowledgement(v_record_id,encode(digest(token,'sha256'),'hex'));
 if result->>'id' is null then raise exception 'Token not prepared: %',result; end if;
 result:=public.prepare_instructor_acknowledgement(v_record_id,encode(digest(token||'other','sha256'),'hex'));
 if result->>'duplicateSuppressed'<>'true' then raise exception 'Duplicate not suppressed'; end if;
 result:=public.get_instructor_acknowledgement(token);
 if result->>'valid'<>'true' or result->>'studentName'<>'Adam Roberts' then raise exception 'Wrong acknowledgement details: %',result; end if;
 result:=public.acknowledge_instructor_with_token(token,'Rollback test');
 if result->>'success'<>'true' then raise exception 'Acknowledgement failed: %',result; end if;
 result:=public.acknowledge_instructor_with_token(token,'Rollback test');
 if result->>'success'<>'false' then raise exception 'Token reuse allowed'; end if;
 if not exists(select 1 from public.instructor_acknowledgement_tokens where review_record_id=v_record_id and used_at is not null and acknowledged_name='Adam Roberts') then raise exception 'Missing acknowledgement audit'; end if;
end $$;
rollback;
select 'PASS: draft excluded; submission queued; token scoped to Adam; duplicate suppressed; acknowledgement audited; token reuse rejected; all test changes rolled back' result;
