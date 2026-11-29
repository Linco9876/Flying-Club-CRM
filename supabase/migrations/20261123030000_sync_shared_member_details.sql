
alter table public.users add column if not exists emergency_contact_updated_at timestamptz;
alter table public.users add column if not exists birthdate_updated_at timestamptz;
-- Mark explicit writes, including clearing an already-blank account field.
create or replace function private.mark_shared_member_details() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if tg_argv[0]='contact' then new.emergency_contact_updated_at:=clock_timestamp();
 else new.birthdate_updated_at:=clock_timestamp(); end if;
 return new;
end $$;
create trigger z_mark_member_contact before update of emergency_contact_name,emergency_contact_phone,emergency_contact_relationship on public.users
for each row execute function private.mark_shared_member_details('contact');
create trigger z_mark_member_birthdate before update of date_of_birth on public.users
for each row execute function private.mark_shared_member_details('birthdate');

create or replace function private.mirror_shared_member_details() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if tg_argv[0]='contact' then
 update public.students set emergency_contact_name=new.emergency_contact_name,
 emergency_contact_phone=new.emergency_contact_phone,emergency_contact_relationship=new.emergency_contact_relationship
 where id=new.id and (emergency_contact_name,emergency_contact_phone,emergency_contact_relationship)
 is distinct from (new.emergency_contact_name,new.emergency_contact_phone,new.emergency_contact_relationship);
 else
 update public.students set date_of_birth=new.date_of_birth where id=new.id and date_of_birth is distinct from new.date_of_birth;
 end if;
 return new;
end $$;
create trigger sync_member_contact after update of emergency_contact_name,emergency_contact_phone,emergency_contact_relationship on public.users
for each row execute function private.mirror_shared_member_details('contact');
create trigger sync_member_birthdate after update of date_of_birth on public.users
for each row execute function private.mirror_shared_member_details('birthdate');

-- Old browser tabs and secondary writes cannot restore a stale student mirror.
-- Qualification, medical, membership and course fields remain independently managed.
create or replace function private.keep_student_member_details_current() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare u public.users;
begin
 select * into u from public.users where id=new.id;
 if u.emergency_contact_updated_at is not null then
  new.emergency_contact_name:=u.emergency_contact_name;
  new.emergency_contact_phone:=u.emergency_contact_phone;
  new.emergency_contact_relationship:=u.emergency_contact_relationship;
 end if;
 if u.birthdate_updated_at is not null then new.date_of_birth:=u.date_of_birth; end if;
 return new;
end $$;
create trigger z_keep_student_member_details_current before insert or update of emergency_contact_name,emergency_contact_phone,emergency_contact_relationship,date_of_birth on public.students
for each row execute function private.keep_student_member_details_current();
revoke all on function private.mark_shared_member_details(),private.mirror_shared_member_details(),private.keep_student_member_details_current() from public,anon,authenticated,service_role;

do $migration$
declare definition text;
begin
 select pg_get_functiondef('public.save_my_welcome_setup(jsonb,jsonb,boolean)'::regprocedure) into definition;
 definition:=replace(definition,'else coalesce(nullif(u.phone,''''),u.mobile_phone) end;', 'else u.phone end;');
 execute definition;
end
$migration$;
