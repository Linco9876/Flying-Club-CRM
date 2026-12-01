-- The legacy policy uses the instructor attribution to scope staff access.
-- Attribution alone does not establish the caller's instructor role.
alter policy "Instructors can manage endorsements" on public.endorsements
  using (
    (select public.current_user_has_staff_role())
    and (
      instructor_id = (select auth.uid())
      or exists (select 1 from public.users where id = (select auth.uid()) and role = 'admin')
    )
  )
  with check (
    (select public.current_user_has_staff_role())
    and (
      instructor_id = (select auth.uid())
      or exists (select 1 from public.users where id = (select auth.uid()) and role = 'admin')
    )
  );
