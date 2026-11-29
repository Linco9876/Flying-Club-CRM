-- Keep the existing RPC signatures and accept the older signup/setup payloads.
do $migration$
declare
  source text;
  revised text;
begin
  source := pg_get_functiondef('public.handle_new_user()'::regprocedure);
  revised := replace(source, '(id, email, name, phone, role)', '(id, email, name, phone, mobile_phone, role)');
  revised := replace(revised, $old$NEW.raw_user_meta_data->>'phone',$old$,
    $new$NEW.raw_user_meta_data->>'phone',
    nullif(btrim(NEW.raw_user_meta_data->>'mobile_phone'), ''),$new$);
  revised := replace(revised, 'phone = COALESCE(EXCLUDED.phone, users.phone),',
    E'phone = COALESCE(EXCLUDED.phone, users.phone),\n    mobile_phone = COALESCE(EXCLUDED.mobile_phone, users.mobile_phone),');
  if revised = source or strpos(revised, 'phone, mobile_phone, role') = 0
    or strpos(revised, $key$NEW.raw_user_meta_data->>'mobile_phone'$key$) = 0
    or strpos(revised, 'mobile_phone = COALESCE(EXCLUDED.mobile_phone, users.mobile_phone)') = 0 then
    raise exception 'Signup profile insert has changed. Review the mobile field migration.';
  end if;
  execute revised;

  source := pg_get_functiondef('public.save_my_welcome_setup(jsonb,jsonb,boolean)'::regprocedure);
  revised := replace(source, $old$('name','phone','address'$old$, $new$('name','phone','mobile_phone','address'$new$);
  revised := replace(revised, $old$ u.address:=case$old$,
    $new$ u.mobile_phone:=case when p_profile?'mobile_phone' then nullif(trim(p_profile->>'mobile_phone'),'') else u.mobile_phone end;
 u.address:=case$new$);
  revised := replace(revised, $old$coalesce(trim(u.phone),'')=''$old$,
    $new$coalesce(nullif(trim(u.mobile_phone),''),nullif(trim(u.home_phone),''),nullif(trim(u.work_phone),''),nullif(trim(u.phone),'')) is null$new$);
  revised := replace(revised, 'phone=u.phone,address=u.address', 'phone=u.phone,mobile_phone=u.mobile_phone,address=u.address');
  if revised = source or strpos(revised, $key$'phone','mobile_phone','address'$key$) = 0
    or strpos(revised, 'u.mobile_phone:=case') = 0
    or strpos(revised, 'nullif(trim(u.home_phone)') = 0
    or strpos(revised, 'mobile_phone=u.mobile_phone,address=') = 0 then
    raise exception 'Welcome setup function has changed. Review the mobile field migration.';
  end if;
  execute revised;

  select pg_get_functiondef(oid) into strict source
  from pg_proc
  where pronamespace = 'public'::regnamespace
    and proname = 'submit_membership_application'
    and 'p_update_profile' = any(proargnames);
  revised := regexp_replace(source,
    $pattern$[[:space:]]+phone = case[[:space:]]+when p_update_profile then nullif\(trim\(coalesce\(p_phone, ''\)\), ''\)[[:space:]]+else phone[[:space:]]+end,$pattern$, '');
  if revised = source or strpos(revised, 'mobile_phone = case') = 0 then
    raise exception 'Membership submission function has changed. Review the mobile field migration.';
  end if;
  execute revised;
end
$migration$;

notify pgrst, 'reload schema';
