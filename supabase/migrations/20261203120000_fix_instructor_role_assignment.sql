-- A role edit affects one account, and should never synchronously rewrite the
-- whole club calendar. Keep the booking triggers and eligibility checks in use.
create function private.refresh_instructor_role_bookings(p_instructor_id uuid, p_include_supervising boolean)
returns void language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  v_released_slots tstzmultirange;
begin
  with affected as materialized (
    select b.id, b.start_time, b.end_time, b.supervising_instructor_id, b.supervision_status
    from public.bookings b
    where b.deleted_at is null
      and b.end_time > now()
      and b.status not in ('cancelled', 'no-show', 'completed')
      and (b.instructor_id = p_instructor_id or (p_include_supervising and b.supervising_instructor_id = p_instructor_id))
  ), refreshed as (
    update public.bookings b set updated_at = clock_timestamp()
    from affected previous
    where b.id = previous.id
    returning previous.start_time, previous.end_time,
      previous.supervision_status as old_status, previous.supervising_instructor_id as old_supervisor,
      b.supervision_status as new_status, b.supervising_instructor_id as new_supervisor
  )
  select range_agg(tstzrange(r.start_time, r.end_time, '[)')) into v_released_slots
  from refreshed r
  where r.old_supervisor is not null and r.old_status in ('assigned', 'acknowledged')
    and (r.old_supervisor is distinct from r.new_supervisor or r.new_status not in ('assigned', 'acknowledged'));

  if v_released_slots is null then return; end if;

  -- A released assignment can make an overlapping uncovered booking eligible.
  -- Use its own supervision window, including briefing and debriefing time.
  with candidates as (
    select b.id
    from public.bookings b
    left join public.instructor_supervision_requirements r on r.instructor_id = b.instructor_id
      and r.effective_from <= (b.start_time at time zone 'Australia/Sydney')::date
      and (r.effective_to is null or r.effective_to >= (b.end_time at time zone 'Australia/Sydney')::date)
    where b.instructor_id is not null and b.deleted_at is null
      and b.end_time > now() and b.status not in ('cancelled', 'no-show', 'completed')
      and b.supervision_status = 'pending' and b.supervising_instructor_id is null
      and tstzrange(
        b.start_time - make_interval(mins => coalesce(r.preflight_minutes, 30)),
        b.end_time + make_interval(mins => coalesce(r.postflight_minutes, 30)),
        '[)'
      ) && v_released_slots
  )
  update public.bookings b set updated_at = clock_timestamp()
  from candidates c where b.id = c.id;
end;
$$;

revoke all on function private.refresh_instructor_role_bookings(uuid, boolean) from public, anon, authenticated, service_role;

create function private.refresh_bookings_after_supervision_requirement()
returns trigger language plpgsql security definer set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'UPDATE'
    and to_jsonb(old) - 'updated_at' is not distinct from to_jsonb(new) - 'updated_at'
  then
    return null;
  end if;
  if tg_op = 'DELETE' or (tg_op = 'UPDATE' and old.instructor_id is distinct from new.instructor_id) then
    perform private.refresh_instructor_role_bookings(old.instructor_id, false);
  end if;
  if tg_op <> 'DELETE' then
    perform private.refresh_instructor_role_bookings(new.instructor_id, false);
  end if;
  return null;
end;
$$;

revoke all on function private.refresh_bookings_after_supervision_requirement() from public, anon, authenticated, service_role;

drop trigger if exists refresh_supervision_after_requirement on public.instructor_supervision_requirements;
drop trigger if exists refresh_booking_supervision_after_requirement on public.instructor_supervision_requirements;
create trigger refresh_booking_supervision_after_requirement
after insert or update or delete on public.instructor_supervision_requirements
for each row execute function private.refresh_bookings_after_supervision_requirement();

create function private.reconcile_instructor_role_supervision(p_instructor_id uuid)
returns void language plpgsql security definer set search_path = pg_catalog, public
as $$
begin
  if not exists (select 1 from public.users where id = p_instructor_id) then
    return;
  end if;

  if public.instructor_requires_role_supervision(p_instructor_id) then
    insert into public.instructor_supervision_requirements (
      instructor_id, supervision_required, activity_types, locations, preflight_minutes,
      postflight_minutes, effective_from, role_mandated
    ) values (p_instructor_id, true, array['flight'], array[]::text[], 30, 30, current_date, true)
    on conflict (instructor_id) do nothing;
  else
    delete from public.instructor_supervision_requirements r
    where r.instructor_id = p_instructor_id and r.role_mandated;
  end if;

  -- A manual requirement may already cover this instructor, or the account
  -- may itself be assigned as a supervisor. Review those bookings as well.
  perform private.refresh_instructor_role_bookings(p_instructor_id, true);
end;
$$;

revoke all on function private.reconcile_instructor_role_supervision(uuid) from public, anon, authenticated, service_role;

create or replace function public.refresh_role_based_supervision_requirements()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_roles constant text[] := array['instructor', 'senior_instructor', 'cfi'];
begin
  if tg_op = 'UPDATE' and old.role is not distinct from new.role
    and (tg_table_name = 'users' or to_jsonb(old)->>'user_id' is not distinct from to_jsonb(new)->>'user_id')
  then
    return null;
  end if;

  if tg_table_name = 'users' then
    if old.role = any(v_roles) or new.role = any(v_roles) then
      perform private.reconcile_instructor_role_supervision(new.id);
    end if;
    return null;
  end if;

  if tg_op = 'DELETE' then
    if old.role = any(v_roles) then
      perform private.reconcile_instructor_role_supervision(old.user_id);
    end if;
  elsif tg_op = 'INSERT' then
    if new.role = any(v_roles) then
      perform private.reconcile_instructor_role_supervision(new.user_id);
    end if;
  elsif old.role = any(v_roles) or new.role = any(v_roles) then
    if old.user_id is distinct from new.user_id then
      perform private.reconcile_instructor_role_supervision(old.user_id);
    end if;
    perform private.reconcile_instructor_role_supervision(new.user_id);
  end if;

  return null;
end;
$$;

revoke all on function public.refresh_role_based_supervision_requirements() from public, anon, authenticated, service_role;

create function public.set_portal_user_roles(p_user_id uuid, p_expected_roles text[], p_roles text[])
returns void language plpgsql security invoker set search_path = pg_catalog, public, auth
as $$
declare
  v_profile public.users%rowtype;
  v_current text[];
  v_expected text[];
  v_next text[];
  v_primary text;
begin
  if not public.current_user_is_admin() then
    raise exception 'Sign in as an administrator and verify two-factor authentication to change roles.' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_roles), 0) = 0 or exists (
    select 1 from unnest(p_roles) input(role)
    where role is null or role not in ('admin', 'instructor', 'senior_instructor', 'pilot', 'student', 'cfi')
  ) then
    raise exception 'Choose at least one valid portal role.' using errcode = '22023';
  end if;

  select array_agg(distinct role order by role) into v_next from unnest(p_roles) input(role);
  if 'student' = any(v_next) and cardinality(v_next) > 1 then
    raise exception 'Student must be the only role on the account.' using errcode = '22023';
  end if;
  if 'cfi' = any(v_next) and not ('instructor' = any(v_next)) then
    raise exception 'CFI/DCFI review authority requires the Instructor role.' using errcode = '22023';
  end if;
  if p_user_id = auth.uid() and not ('admin' = any(v_next)) then
    raise exception 'You must keep your own administrator access.' using errcode = '42501';
  end if;

  select * into v_profile from public.users where id = p_user_id for update;
  if not found then
    raise exception 'The portal account could not be found.' using errcode = '22023';
  end if;

  select array_agg(distinct role order by role) into v_current
  from (
    select r.role from public.user_roles r where r.user_id = p_user_id
    union all select v_profile.role
    union all select 'senior_instructor' where v_profile.is_senior_instructor
  ) current_roles;
  select array_agg(distinct role order by role) into v_expected from unnest(p_expected_roles) input(role);
  if v_current is distinct from v_expected and v_current is distinct from v_next then
    raise exception 'Roles changed since you opened this page. Review the current roles and try again.' using errcode = '40001';
  end if;

  -- Existing database triggers protect the order of the CFI dependency.
  delete from public.user_roles where user_id = p_user_id and role = 'cfi' and not (role = any(v_next));
  insert into public.user_roles (user_id, role)
  select p_user_id, role from unnest(v_next) input(role) where role <> 'cfi'
  on conflict (user_id, role) do nothing;
  if 'cfi' = any(v_next) then
    insert into public.user_roles (user_id, role) values (p_user_id, 'cfi') on conflict (user_id, role) do nothing;
  end if;
  delete from public.user_roles where user_id = p_user_id and not (role = any(v_next));

  v_primary := case
    when 'admin' = any(v_next) then 'admin'
    when 'senior_instructor' = any(v_next) then 'senior_instructor'
    when 'instructor' = any(v_next) then 'instructor'
    when 'pilot' = any(v_next) then 'pilot'
    else 'student'
  end;
  update public.users set role = v_primary, is_senior_instructor = 'senior_instructor' = any(v_next)
  where id = p_user_id and (role is distinct from v_primary or is_senior_instructor is distinct from ('senior_instructor' = any(v_next)));
end;
$$;

revoke all on function public.set_portal_user_roles(uuid, text[], text[]) from public, anon, authenticated, service_role;
grant execute on function public.set_portal_user_roles(uuid, text[], text[]) to authenticated;

insert into private.function_permission_manifest (
  signature, function_name, classification, allowed_roles, security_definer, fixed_search_path, rationale, reviewed_at
) values (
  'public.set_portal_user_roles(p_user_id uuid, p_expected_roles text[], p_roles text[])', 'set_portal_user_roles',
  'authenticated_self_service', array['authenticated']::text[], false, true,
  'MFA-verified admins can edit portal roles atomically under the existing role policies and dependencies.', date '2026-12-03'
);

select private.assert_function_permission_manifest();
