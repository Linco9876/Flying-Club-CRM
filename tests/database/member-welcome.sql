
begin;
select set_config('request.jwt.claims',jsonb_build_object('sub',(select id from public.users where is_active and role='pilot' and coalesce(portal_access_scope,'full')='full' limit 1),'role','authenticated','aal','aal1')::text,true);
set local role authenticated;
do $$
declare mine uuid:=auth.uid(); saved jsonb;
begin
 if mine is null then raise exception 'Fixture missing'; end if;
 saved:=public.save_my_welcome_setup('{"name":"Welcome test","phone":"0400000000","address":"Test address","emergency_contact_name":"Test contact","emergency_contact_phone":"0400000001","emergency_contact_relationship":"Friend"}','{"intentions":["club"],"confirmed":true,"step":2}',true);
 if saved->>'completed_at' is null then raise exception 'Completion missing'; end if;
 if (select count(*) from public.member_welcome_setup where user_id<>mine)<>0 then raise exception 'Another member visible'; end if;
 begin
  perform public.save_my_welcome_setup('{"role":"admin"}','{"intentions":[]}',false);
  raise exception 'TEST FAILED role writable';
 exception when others then if sqlerrm not like 'This profile field%' then raise; end if; end;
 begin
  perform public.save_my_welcome_setup('{"phone":""}','{"intentions":["club"],"confirmed":true}',true);
  raise exception 'TEST FAILED incomplete completion';
 exception when others then if sqlerrm not like 'Please complete%' then raise; end if; end;
 begin
  update public.member_welcome_setup set completed_at=now();
  raise exception 'TEST FAILED direct write';
 exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin
 if not exists(select 1 from public.member_welcome_audit where user_id=auth.uid() and after_record->'setup'->>'completed_at' is not null) then raise exception 'Audit missing'; end if;
 if has_function_privilege('anon','public.save_my_welcome_setup(jsonb,jsonb,boolean)','execute') then raise exception 'Anonymous access'; end if;
end $$;
rollback;
