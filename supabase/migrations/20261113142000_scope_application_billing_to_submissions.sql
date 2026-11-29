do $$ declare definition text;
begin
 definition:=pg_get_functiondef('public.queue_submitted_membership_invoice()'::regprocedure);
 definition:=replace(definition,' if not enabled then return new; end if;',' if not enabled or new.status <> ''pending'' or auth.uid() is distinct from new.user_id then return new; end if;');
 execute definition;
end $$;
