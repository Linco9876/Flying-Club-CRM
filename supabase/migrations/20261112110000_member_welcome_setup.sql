
create table public.member_welcome_setup (
 user_id uuid primary key references public.users(id) on delete cascade,
 answers jsonb not null default '{}'::jsonb,
 completed_at timestamptz,
 updated_at timestamptz not null default now()
);
alter table public.member_welcome_setup enable row level security;
create policy welcome_self_read on public.member_welcome_setup for select to authenticated using(user_id=auth.uid());
grant select on public.member_welcome_setup to authenticated;
revoke insert,update,delete on public.member_welcome_setup from anon,authenticated;
create table public.member_welcome_audit (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references public.users(id),
 actor_id uuid not null,
 before_record jsonb,
 after_record jsonb not null,
 created_at timestamptz not null default now()
);
alter table public.member_welcome_audit enable row level security;
create policy welcome_audit_staff_read on public.member_welcome_audit for select to authenticated
 using (exists(select 1 from public.user_roles where user_id=auth.uid() and role='admin'));
grant select on public.member_welcome_audit to authenticated;
revoke insert,update,delete on public.member_welcome_audit from anon,authenticated;

create or replace function public.save_my_welcome_setup(p_profile jsonb,p_answers jsonb,p_complete boolean default false)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare u public.users; old_u public.users; old_s public.member_welcome_setup; result public.member_welcome_setup; k text;
begin
 if auth.uid() is null then raise exception 'Please sign in'; end if;
 select * into u from public.users where id=auth.uid() for update;
 if not found or u.portal_access_scope in ('guest_placeholder','trial_voucher') then raise exception 'A full portal account is required'; end if;
 old_u:=u;
 select * into old_s from public.member_welcome_setup where user_id=auth.uid();
 if jsonb_typeof(p_profile) is distinct from 'object' or jsonb_typeof(p_answers) is distinct from 'object' then raise exception 'Invalid setup details'; end if;
 if octet_length(p_answers::text)>16000 then raise exception 'Setup answers are too long'; end if;
 for k in select jsonb_object_keys(p_profile) loop
  if k not in ('name','phone','address','emergency_contact_name','emergency_contact_phone','emergency_contact_relationship') then raise exception 'This profile field cannot be changed here'; end if;
  if jsonb_typeof(p_profile->k) <> 'string' or length(p_profile->>k)>1000 then raise exception 'Invalid profile field'; end if;
 end loop;
 u.name:=case when p_profile?'name' then trim(p_profile->>'name') else u.name end;
 u.phone:=case when p_profile?'phone' then trim(p_profile->>'phone') else coalesce(nullif(u.phone,''),u.mobile_phone) end;
 u.address:=case when p_profile?'address' then trim(p_profile->>'address') else u.address end;
 u.emergency_contact_name:=case when p_profile?'emergency_contact_name' then trim(p_profile->>'emergency_contact_name') else u.emergency_contact_name end;
 u.emergency_contact_phone:=case when p_profile?'emergency_contact_phone' then trim(p_profile->>'emergency_contact_phone') else u.emergency_contact_phone end;
 u.emergency_contact_relationship:=case when p_profile?'emergency_contact_relationship' then trim(p_profile->>'emergency_contact_relationship') else u.emergency_contact_relationship end;
 if p_complete and (coalesce(trim(u.name),'')='' or coalesce(trim(u.phone),'')='' or coalesce(trim(u.address),'')='' or coalesce(trim(u.emergency_contact_name),'')='' or coalesce(trim(u.emergency_contact_phone),'')='' or coalesce(trim(u.emergency_contact_relationship),'')='') then raise exception 'Please complete your contact and emergency contact details'; end if;
 if p_complete and (p_answers->>'confirmed' is distinct from 'true' or jsonb_typeof(p_answers->'intentions') is distinct from 'array' or jsonb_array_length(p_answers->'intentions')=0) then raise exception 'Please confirm your details and choose your plans'; end if;
 update public.users set name=u.name,phone=u.phone,address=u.address,emergency_contact_name=u.emergency_contact_name,emergency_contact_phone=u.emergency_contact_phone,emergency_contact_relationship=u.emergency_contact_relationship,updated_at=now() where id=auth.uid();
 -- Keep the legacy student contact mirror consistent, without touching qualifications.
 update public.students set emergency_contact_name=u.emergency_contact_name,emergency_contact_phone=u.emergency_contact_phone,emergency_contact_relationship=u.emergency_contact_relationship where id=auth.uid();
 insert into public.member_welcome_setup(user_id,answers,completed_at) values(auth.uid(),p_answers,case when p_complete then now() end)
 on conflict(user_id) do update set answers=excluded.answers,completed_at=case when p_complete then now() else null end,updated_at=now() returning * into result;
 insert into public.member_welcome_audit(user_id,actor_id,before_record,after_record)
 values(auth.uid(),auth.uid(),jsonb_build_object('profile',to_jsonb(old_u),'setup',to_jsonb(old_s)),jsonb_build_object('profile',to_jsonb(u),'setup',to_jsonb(result)));
 return to_jsonb(result);
end $$;
revoke all on function public.save_my_welcome_setup(jsonb,jsonb,boolean) from public,anon;
grant execute on function public.save_my_welcome_setup(jsonb,jsonb,boolean) to authenticated;
insert into private.function_permission_manifest(signature,function_name,classification,allowed_roles,security_definer,fixed_search_path,rationale,reviewed_at)
values('public.save_my_welcome_setup(p_profile jsonb, p_answers jsonb, p_complete boolean)','save_my_welcome_setup','authenticated_self_service',array['authenticated'],true,true,'Only auth.uid profile contact fields and welcome answers; no roles, membership, qualifications or billing changes.',current_date)
on conflict(signature) do nothing;
notify pgrst,'reload schema';
