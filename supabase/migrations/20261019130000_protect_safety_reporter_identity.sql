-- Raw rows contain confidential reporter identities. Member reads use the
-- redacted function below; insert and staff update policies remain unchanged.
drop policy "Full portal users can read relevant safety reports" on public.safety_reports;
create policy "Staff read full safety reports" on public.safety_reports
for select to authenticated using (
  public.current_user_has_full_portal_access()
  and public.current_user_has_staff_role()
  and public.staff_session_has_required_assurance()
);

create function public.list_visible_safety_reports()
returns setof jsonb language sql stable security definer
set search_path = pg_catalog, public, auth
as $$
  select (to_jsonb(r) - 'reporter_id') || jsonb_build_object(
    'reporter_id', case when public.current_user_has_staff_role() then r.reporter_id else null end,
    'reporter', case when public.current_user_has_staff_role() then jsonb_build_object('name', u.name) else null end,
    'is_own_report', r.reporter_id = auth.uid(),
    'category', jsonb_build_object('name', c.name),
    'aircraft', jsonb_build_object('registration', a.registration)
  )
  from public.safety_reports r
  left join public.users u on u.id = r.reporter_id
  left join public.safety_report_categories c on c.id = r.category_id
  left join public.aircraft a on a.id = r.aircraft_id
  where public.current_user_has_full_portal_access()
    and public.staff_session_has_required_assurance()
    and (public.current_user_has_staff_role() or r.reporter_id = auth.uid() or auth.uid() = any(r.involved_user_ids))
  order by r.occurrence_at desc nulls last, r.created_at desc, r.id;
$$;
revoke all on function public.list_visible_safety_reports() from public, anon;
grant execute on function public.list_visible_safety_reports() to authenticated, service_role;
