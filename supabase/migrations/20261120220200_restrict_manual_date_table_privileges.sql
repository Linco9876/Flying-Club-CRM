REVOKE ALL ON public.instructor_manual_due_dates FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.instructor_manual_due_dates TO authenticated;
GRANT INSERT (instructor_id,check_type,due_date,notes) ON public.instructor_manual_due_dates TO authenticated;
NOTIFY pgrst,'reload schema';
