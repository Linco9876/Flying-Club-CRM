-- Flight logs currently retain the reserved booking end time, not touchdown time.
-- A positive logged duration and a started flight identify an attachable record.
do $$
declare definition text;
begin
 select pg_get_functiondef('private.prepare_rpc_review()'::regprocedure) into definition;
 if position('or f.end_time>now()' in definition)=0 then
   raise exception 'Expected flight-test time guard was not found';
 end if;
 definition:=replace(definition,'or f.end_time>now()','or f.start_time>now()');
 definition:=replace(definition,
 'Attach an actual flight log for this candidate before submitting the RAAus flight test',
 'Attach a logged flight for this candidate with a start time that has passed, a valid time range and positive flight hours');
 execute definition;
end $$;
