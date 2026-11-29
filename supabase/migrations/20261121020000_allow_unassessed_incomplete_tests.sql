do $$
declare definition text;
begin
 select pg_get_functiondef('private.prepare_rpc_review()'::regprocedure) into definition;
 if position('and result=''further_training'')' in definition)=0 then raise exception 'Expected outcome guard not found'; end if;
 definition:=replace(definition,'and result=''further_training'')','and result in (''further_training'',''not_assessed''))');
 definition:=replace(definition,'Mark the components requiring further training in the checklist','Mark at least one component as Further training or Not assessed before submitting this outcome');
 execute definition;
end $$;
