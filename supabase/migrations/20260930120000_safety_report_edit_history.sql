-- Every report mutation is audited in the same transaction, including API writes.
alter table public.safety_reports add column revision integer not null default 0;
create table public.safety_report_history (
 id uuid primary key default gen_random_uuid(),
 report_id uuid not null,
 action text not null check (action in ('baseline','created','updated','deleted')),
 changed_at timestamptz not null default clock_timestamp(),
 changed_by uuid,
 changed_by_name text not null,
 old_values jsonb,
 new_values jsonb
);
create index safety_report_history_report_idx on public.safety_report_history(report_id,changed_at desc);
alter table public.safety_report_history enable row level security;
revoke all on public.safety_report_history from public,anon,authenticated;
grant select on public.safety_report_history to authenticated;
create policy "Staff can read safety audit history" on public.safety_report_history
 for select to authenticated using (
 public.current_user_has_full_portal_access() and public.current_user_has_staff_role()
 and public.staff_session_has_required_assurance());
insert into public.safety_report_history(report_id,action,changed_by_name,new_values)
select id,'baseline','Audit tracking enabled',to_jsonb(r) from public.safety_reports r;

create or replace function private.audit_safety_report_write()
returns trigger language plpgsql security definer set search_path=pg_catalog,public,auth as $$
declare actor_name text;
begin
 if tg_op='UPDATE' then
   if new.id is distinct from old.id or new.reporter_id is distinct from old.reporter_id
      or new.created_at is distinct from old.created_at then
     raise exception 'Original safety report identity, reporter and creation date cannot be changed';
   end if;
   if (to_jsonb(new)-array['updated_at','revision']) is not distinct from
      (to_jsonb(old)-array['updated_at','revision']) then return old; end if;
   new.revision := old.revision+1;
   new.updated_at := clock_timestamp();
 elsif tg_op='INSERT' then
   new.revision := 0;
 end if;
 if tg_op <> 'DELETE' and (btrim(new.title)='' or btrim(new.description)='') then
   raise exception 'Safety report title and description are required';
 end if;
 select name into actor_name from public.users where id=auth.uid();
 insert into public.safety_report_history(report_id,action,changed_by,changed_by_name,old_values,new_values)
 values(case when tg_op='DELETE' then old.id else new.id end,
   case tg_op when 'INSERT' then 'created' when 'UPDATE' then 'updated' else 'deleted' end,
   auth.uid(),coalesce(actor_name,case when auth.uid() is null then 'System' else auth.uid()::text end),
   case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end,
   case when tg_op in ('UPDATE','INSERT') then to_jsonb(new) end);
 if tg_op='DELETE' then return old; end if;
 return new;
end; $$;
revoke all on function private.audit_safety_report_write() from public,anon,authenticated;
create trigger audit_safety_report_write before insert or update or delete on public.safety_reports
 for each row execute function private.audit_safety_report_write();

