-- Append-only baseline dates for checks completed outside the portal.
CREATE TABLE public.instructor_manual_due_dates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  instructor_id uuid NOT NULL REFERENCES public.users(id),
  check_type text NOT NULL CHECK (check_type IN ('sp_check','renewal')),
  due_date date NOT NULL,
  notes text NOT NULL CHECK (length(btrim(notes)) BETWEEN 3 AND 2000),
  recorded_by uuid NOT NULL DEFAULT auth.uid() REFERENCES public.users(id),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX ON public.instructor_manual_due_dates(instructor_id,check_type,recorded_at DESC);
ALTER TABLE public.instructor_manual_due_dates ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON public.instructor_manual_due_dates TO authenticated;
REVOKE UPDATE, DELETE ON public.instructor_manual_due_dates FROM authenticated;
CREATE POLICY read_instructor_manual_dates ON public.instructor_manual_due_dates
FOR SELECT TO authenticated USING (public.current_user_is_cfi() OR instructor_id=auth.uid());
CREATE POLICY add_instructor_manual_dates ON public.instructor_manual_due_dates
FOR INSERT TO authenticated WITH CHECK (
  public.current_user_is_cfi() AND recorded_by=auth.uid()
  AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id=instructor_id AND r.role IN ('instructor','senior_instructor'))
  AND NOT EXISTS (
    SELECT 1 FROM public.instructor_compliance_records r
    WHERE r.candidate_instructor_id=instructor_id AND r.status='completed'
      AND r.outcome='satisfactory' AND r.voided_at IS NULL
      AND (instructor_manual_due_dates.check_type='sp_check' OR r.check_type IN ('renewal','initial_issue'))
  )
);
COMMENT ON TABLE public.instructor_manual_due_dates IS 'Append-only audit history of manually recorded baseline due dates. Completed compliance records take precedence; these entries never constitute a passed check.';
NOTIFY pgrst,'reload schema';
