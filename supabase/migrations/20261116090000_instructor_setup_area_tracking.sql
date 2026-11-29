create table public.instructor_setup (
 user_id uuid primary key references public.users(id) on delete cascade,
 contact_confirmed boolean not null default false,
 qualifications_confirmed boolean not null default false,
 roster_confirmed boolean not null default false,
 capabilities text not null default '',
 qualifications_verified boolean not null default false,
 authorisations_verified boolean not null default false,
 rates_verified boolean not null default false,
 updated_at timestamptz not null default now(),
 updated_by uuid references public.users(id) on delete set null
);
create table public.instructor_area_mappings (
 mapping_key text primary key,
 user_id uuid unique references public.users(id) on delete cascade,
 tenant_id text not null, category_id text not null, category_name text not null,
 option_id text not null, option_name text not null,
 updated_at timestamptz not null default now(),
 updated_by uuid references public.users(id) on delete set null,
 check ((user_id is null and mapping_key='flying-school') or mapping_key=user_id::text),
 unique(tenant_id,category_id,option_id)
);
create table public.instructor_setup_history (
 id uuid primary key default gen_random_uuid(), table_name text not null,
 record_key text not null, old_values jsonb, new_values jsonb,
 changed_at timestamptz not null default now(), changed_by uuid
);
create table public.invoice_tracking_snapshots (
 entity_type text not null check(entity_type in ('flight','ground')),
 entity_id uuid not null, tenant_id text not null,
 instructor_id uuid references public.users(id) on delete set null,
 tracking jsonb not null, created_at timestamptz not null default now(),
 primary key(entity_type,entity_id,tenant_id)
);
alter table public.instructor_setup enable row level security;
alter table public.instructor_area_mappings enable row level security;
alter table public.instructor_setup_history enable row level security;
alter table public.invoice_tracking_snapshots enable row level security;
revoke all on public.instructor_setup,public.instructor_area_mappings,public.instructor_setup_history,public.invoice_tracking_snapshots from anon,authenticated;
grant select on public.instructor_setup,public.instructor_area_mappings,public.instructor_setup_history to authenticated;
grant all on public.instructor_setup,public.instructor_area_mappings,public.instructor_setup_history,public.invoice_tracking_snapshots to service_role;
create policy setup_read on public.instructor_setup for select to authenticated using(user_id=auth.uid() or public.current_user_is_admin());
create policy area_read on public.instructor_area_mappings for select to authenticated using(public.current_user_is_admin());
create policy setup_history_read on public.instructor_setup_history for select to authenticated using(public.current_user_is_admin());

create function public.audit_instructor_setup() returns trigger language plpgsql security definer set search_path=public as $$
begin
 insert into instructor_setup_history(table_name,record_key,old_values,new_values,changed_by)
 values(tg_table_name,coalesce(to_jsonb(new)->>'mapping_key',to_jsonb(new)->>'user_id'),
 case when tg_op='UPDATE' then to_jsonb(old) else null end,to_jsonb(new),coalesce(new.updated_by,auth.uid()));
 return new;
end $$;
create trigger instructor_setup_audit after insert or update on public.instructor_setup for each row execute function public.audit_instructor_setup();
create trigger instructor_area_audit after insert or update on public.instructor_area_mappings for each row execute function public.audit_instructor_setup();

create function public.prepare_new_instructor_setup() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.role in ('instructor','senior_instructor','cfi','dcfi') then
  insert into instructor_setup(user_id) values(new.user_id) on conflict do nothing;
 end if;
 return new;
end $$;
create trigger new_instructor_setup after insert or update of role on public.user_roles for each row execute function public.prepare_new_instructor_setup();
insert into public.instructor_setup(user_id)
 select distinct user_id from public.user_roles where role in ('instructor','senior_instructor','cfi','dcfi') on conflict do nothing;

create function public.save_instructor_setup(p_user_id uuid,p_details jsonb) returns void
language plpgsql security definer set search_path=public,auth as $$
declare admin boolean:=public.current_user_is_admin(); u public.users%rowtype;
begin
 if not admin and (auth.uid() is null or auth.uid()<>p_user_id) then raise exception 'Not authorised'; end if;
 if not exists(select 1 from user_roles where user_id=p_user_id and role in ('instructor','senior_instructor','cfi','dcfi')) then raise exception 'Instructor role required'; end if;
 select * into u from users where id=p_user_id;
 if coalesce((p_details->>'contact_confirmed')::boolean,false) and (nullif(trim(u.name),'') is null or nullif(trim(u.email),'') is null or nullif(trim(u.phone),'') is null) then raise exception 'Complete name, email and phone before confirming contact details'; end if;
 if coalesce((p_details->>'roster_confirmed')::boolean,false) and not exists(select 1 from instructor_weekly_schedules where instructor_id=p_user_id or user_id=p_user_id) then raise exception 'Save working hours in Roster & Availability first'; end if;
 insert into instructor_setup(user_id) values(p_user_id) on conflict do nothing;
 update instructor_setup set
 contact_confirmed=coalesce((p_details->>'contact_confirmed')::boolean,false),
 qualifications_confirmed=coalesce((p_details->>'qualifications_confirmed')::boolean,false),
 roster_confirmed=coalesce((p_details->>'roster_confirmed')::boolean,false),
 capabilities=left(coalesce(p_details->>'capabilities',''),4000),
 qualifications_verified=case when admin then coalesce((p_details->>'qualifications_verified')::boolean,false) else qualifications_verified end,
 authorisations_verified=case when admin then coalesce((p_details->>'authorisations_verified')::boolean,false) else authorisations_verified end,
 rates_verified=case when admin then coalesce((p_details->>'rates_verified')::boolean,false) else rates_verified end,
 updated_by=auth.uid(),updated_at=now() where user_id=p_user_id;
end $$;
revoke all on function public.save_instructor_setup(uuid,jsonb) from public,anon;
grant execute on function public.save_instructor_setup(uuid,jsonb) to authenticated;
revoke all on function public.audit_instructor_setup(),public.prepare_new_instructor_setup() from public,anon,authenticated;

