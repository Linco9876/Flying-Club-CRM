-- Run inside a transaction and always roll back. No worker requests are sent.
begin;
alter table public.membership_application_billing disable trigger kick_membership_application_worker;
do $$
declare member_id uuid; v_application_id uuid; docs uuid[]; rejected boolean:=false;
begin
 select u.id into strict member_id from public.users u join auth.users a on a.id=u.id
 where a.email_confirmed_at is not null and u.is_active
 and not exists(select 1 from public.club_memberships m where m.user_id=u.id and m.legal_status='current')
 and not exists(select 1 from public.membership_applications m where m.user_id=u.id and m.status='pending')
 limit 1;
 perform set_config('request.jwt.claim.sub',member_id::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',member_id,'role','authenticated','aal','aal2')::text,true);
 select array_agg(id) into docs from public.membership_documents where is_current;
 v_application_id:=public.submit_membership_application('full','Rollback test address','Rollback test address','1990-01-01',null,false,true,true,true,true,true,true,'rollback-test',docs);

 if (select count(*) from public.membership_application_billing b where b.application_id=v_application_id and b.user_id=member_id and b.status='queued' and b.amount>0)<>1 then
  raise exception 'Existing-account submission did not queue exactly one invoice';
 end if;
 if not exists(select 1 from public.membership_applications a where a.id=v_application_id and a.status='pending') then raise exception 'Application approval was changed'; end if;
 begin
  perform public.submit_membership_application('full','Rollback test address','Rollback test address','1990-01-01',null,false,true,true,true,true,true,true,'rollback-test',docs);
 exception when others then
  if sqlerrm not like '%already have a pending membership application%' then raise; end if;
  rejected:=true;
 end;
 if not rejected then raise exception 'Duplicate application was accepted'; end if;
 if (select billing_actions_enabled from public.financial_operation_controls where id) or (select renewal_automation_enabled from public.membership_settings where id) then raise exception 'Unrelated billing enabled'; end if;
end $$;
rollback;
select 'PASS: existing-account invoice queued once, duplicate rejected, approval separate; all changes rolled back' as result;

