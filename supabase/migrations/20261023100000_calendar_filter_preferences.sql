create or replace function public.merge_my_preferences(p_preferences jsonb)
returns public.user_preferences
language plpgsql security invoker set search_path = public
as $$
declare result public.user_preferences;
begin
  if auth.uid() is null then raise exception 'Sign in to save preferences'; end if;
  if p_preferences is null or jsonb_typeof(p_preferences) <> 'object' then
    raise exception 'Preferences must be an object';
  end if;
  insert into public.user_preferences(user_id,preferences)
  values(auth.uid(),p_preferences)
  on conflict(user_id) do update
    set preferences=coalesce(user_preferences.preferences,'{}'::jsonb) || excluded.preferences,
        updated_at=now()
  returning * into result;
  return result;
end;
$$;
revoke all on function public.merge_my_preferences(jsonb) from public,anon;
grant execute on function public.merge_my_preferences(jsonb) to authenticated,service_role;
insert into private.function_permission_manifest(signature,function_name,classification,allowed_roles,security_definer,fixed_search_path,rationale,reviewed_at)
values('public.merge_my_preferences(p_preferences jsonb)','merge_my_preferences','authenticated_self_service',array['authenticated','service_role'],false,true,'Atomically merges only the signed-in user preferences under existing row-level security.',date '2026-10-23')
on conflict(signature) do nothing;
notify pgrst,'reload schema';
