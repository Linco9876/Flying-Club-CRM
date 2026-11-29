begin;
do $$
declare admin_id uuid;
begin
 select u.id into admin_id from users u join user_roles r on r.user_id=u.id where u.is_active and r.role='admin' limit 1;
 if admin_id is null then raise exception 'Admin fixture missing'; end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',admin_id,'role','authenticated','aal','aal1')::text,true);
 begin
  perform public.set_billing_actions_enabled(true,'ENABLE BILLING ACTIONS');
  raise exception 'TEST FAILED: aal1 enabled billing';
 exception when others then
  if sqlerrm not like 'Active administrator%' then raise; end if;
 end;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',admin_id,'role','authenticated','aal','aal2')::text,true);
 begin
  perform public.set_billing_actions_enabled(true,'');
  raise exception 'TEST FAILED: blank confirmation enabled billing';
 exception when others then
  if sqlerrm not like 'Type ENABLE BILLING ACTIONS%' then raise; end if;
 end;
 begin
  insert into account_transactions(id) values(gen_random_uuid());
  raise exception 'TEST FAILED: financial write allowed';
 exception when others then
  if sqlerrm not like 'Read-only setup:%' then raise; end if;
 end;
 begin
  perform public.link_verified_xero_contact(admin_id,'not-the-connected-tenant','fake-contact','Test','test@example.invalid',admin_id);
  raise exception 'TEST FAILED: unverified tenant link allowed';
 exception when others then
  if sqlerrm not like 'Connect the verified Xero organisation%' then raise; end if;
 end;
 if (select billing_actions_enabled from financial_operation_controls where id) then raise exception 'TEST FAILED: billing became enabled'; end if;
end $$;
rollback;
