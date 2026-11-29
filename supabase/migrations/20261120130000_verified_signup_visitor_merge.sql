create or replace function public.merge_verified_portal_guest_history(p_user_id uuid)
returns jsonb language plpgsql security definer set search_path=public,auth,pg_temp as $$
declare v_email text; v_profile public.users%rowtype;
begin
 if coalesce(auth.role(),'') <> 'service_role' then raise exception 'Portal service required'; end if;
 select lower(btrim(email)) into v_email from auth.users where id=p_user_id and email_confirmed_at is not null;
 if nullif(v_email,'') is null then raise exception 'Verify your email before linking visitor history'; end if;
 perform pg_advisory_xact_lock(hashtextextended('verified-visitor-email:'||v_email,0));
 select * into v_profile from public.users where id=p_user_id for update;
 if not found or v_profile.portal_access_scope='guest_placeholder' or v_profile.is_active is false
 or lower(btrim(v_profile.email)) is distinct from v_email then raise exception 'Your verified login and portal profile need staff review before linking visitor records'; end if;
 if exists(select 1 from public.users where id<>p_user_id and lower(btrim(email))=v_email and portal_access_scope is distinct from 'guest_placeholder') then
  raise exception 'More than one portal profile uses this email. Please contact the club to combine them';
 end if;
 return public.merge_guest_history_for_new_profile(p_user_id,p_user_id);
end;
$$;
revoke all on function public.merge_verified_portal_guest_history(uuid) from public,anon,authenticated;
grant execute on function public.merge_verified_portal_guest_history(uuid) to service_role;

-- Carry an existing visitor accounting link across even when they have no bookings.
-- Never overwrite a portal user's existing accounting identity.
do $$
declare definition text;
begin
 definition:=pg_get_functiondef('public.merge_guest_history_for_new_profile(uuid,uuid)'::regprocedure);
 if position('update users set phone=' in definition)=0 then raise exception 'Guest merge definition changed; inspect before upgrading'; end if;
 definition:=replace(definition,'    update users set phone=', $patch$
    update public.users u set
      xero_contact_id=contact.xero_contact_id,
      xero_contact_name=contact.xero_contact_name,
      xero_contact_email=contact.xero_contact_email,
      xero_contact_linked_at=coalesce(contact.xero_contact_linked_at,now())
    where u.id=p_user_id and u.xero_contact_id is null and contact.xero_contact_id is not null
      and not exists(select 1 from public.users other where other.id<>u.id and other.xero_contact_id=contact.xero_contact_id);
    update users set phone=$patch$);
 execute definition;
end $$;
