-- Staff preview uses exact, trimmed, case-insensitive email matching.
create or replace function public.preview_guest_email_merge(p_email text)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if not public.current_user_has_staff_role() or not public.staff_session_has_required_assurance() then
    raise exception 'Only signed-in staff can check guest matches';
  end if;
  return (select jsonb_build_object('count',count(*),'names',coalesce(jsonb_agg(name),'[]'::jsonb))
    from casual_contacts where nullif(lower(btrim(email)),'')=nullif(lower(btrim(p_email)),'')
      and promoted_to_user_id is null);
end;
$$;
revoke all on function public.preview_guest_email_merge(text) from public,anon;
grant execute on function public.preview_guest_email_merge(text) to authenticated,service_role;

create or replace function public.merge_guest_history_for_new_profile(p_user_id uuid,p_actor_id uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare target public.users%rowtype; contact public.casual_contacts%rowtype;
  booking_id uuid; result jsonb; merged integer:=0; bookings integer:=0; flights integer:=0;
begin
  if coalesce(auth.role(),'') <> 'service_role' then raise exception 'Portal service required'; end if;
  select * into target from users where id=p_user_id for update;
  if not found or target.portal_access_scope='guest_placeholder' or nullif(btrim(target.email),'') is null then
    raise exception 'A portal profile with an email is required';
  end if;
  for contact in select * from casual_contacts
    where lower(btrim(email))=lower(btrim(target.email)) order by id for update
  loop
    if contact.promoted_to_user_id is not null and contact.promoted_to_user_id<>p_user_id then
      raise exception 'A visitor with this email is already attached to another profile. Review that link first.';
    end if;
    select id into booking_id from public.bookings
      where casual_contact_id=contact.id and is_guest_booking order by created_at,id limit 1;
    if booking_id is not null then
      result:=public.promote_casual_contact_history(booking_id,p_user_id,true,p_actor_id);
      bookings:=bookings+coalesce((result->>'bookingCount')::integer,0);
      flights:=flights+coalesce((result->>'flightLogCount')::integer,0);
    elsif contact.promoted_to_user_id=p_user_id then
      continue;
    else
      update casual_contacts set status='promoted',promoted_to_user_id=p_user_id,
        promoted_at=now(),updated_at=now() where id=contact.id;
      insert into casual_contact_events(casual_contact_id,event_type,target_user_id,actor_id,details)
      values(contact.id,'promoted',p_user_id,p_actor_id,'{"source":"profile_creation_email_match","bookingCount":0}'::jsonb);
    end if;
    update users set phone=coalesce(nullif(btrim(phone),''),nullif(btrim(contact.phone),''))
      where id=p_user_id;
    merged:=merged+1;
  end loop;
  return jsonb_build_object('contactCount',merged,'bookingCount',bookings,'flightLogCount',flights);
end;
$$;
revoke all on function public.merge_guest_history_for_new_profile(uuid,uuid) from public,anon,authenticated;
grant execute on function public.merge_guest_history_for_new_profile(uuid,uuid) to service_role;

insert into private.function_permission_manifest(signature,function_name,classification,allowed_roles,security_definer,fixed_search_path,rationale,reviewed_at)
values
('public.preview_guest_email_merge(p_email text)','preview_guest_email_merge','authenticated_self_service',array['authenticated','service_role'],true,true,'Staff and required assurance only; exact email match preview before profile creation.','2026-10-26'),
('public.merge_guest_history_for_new_profile(p_user_id uuid, p_actor_id uuid)','merge_guest_history_for_new_profile','service_worker',array['service_role'],true,true,'Service-only exact-email guest history transfer after authorised profile provisioning.','2026-10-26')
on conflict(signature) do nothing;
notify pgrst,'reload schema';
