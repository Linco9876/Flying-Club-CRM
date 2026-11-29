CREATE OR REPLACE FUNCTION public.prepare_instructor_compliance_record()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_is_senior boolean;
  v_missing_required integer := 0;
  v_unsatisfactory integer := 0;
  v_course_check_type text;
  v_previous_renewal_due date;
BEGIN
  IF NOT public.current_user_is_cfi() THEN
    RAISE EXCEPTION 'Only a user with CFI/DCFI review authority can manage instructor compliance records';
  END IF;

  IF NEW.examiner_cfi_id <> auth.uid() THEN
    RAISE EXCEPTION 'The signed-in CFI/DCFI reviewer must be the examiner';
  END IF;

  SELECT check_type INTO v_course_check_type
  FROM public.instructor_compliance_courses
  WHERE id = NEW.course_id;

  IF v_course_check_type IS NOT NULL AND NEW.check_type <> v_course_check_type THEN
    RAISE EXCEPTION 'The selected instructor review form does not match the record type';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = NEW.candidate_instructor_id
      AND role = 'senior_instructor'
  ) INTO v_is_senior;

  IF NOT EXISTS (
    SELECT 1 FROM public.users u JOIN auth.users au ON au.id=u.id
    WHERE u.id=NEW.candidate_instructor_id AND coalesce(u.is_active,true)
      AND coalesce(u.portal_access_scope,'full')='full'
  ) THEN RAISE EXCEPTION 'Instructor reviews require an active portal user with login access'; END IF;
  IF v_is_senior THEN NEW.instructor_level := 'senior_instructor';
  ELSIF EXISTS (SELECT 1 FROM public.user_roles WHERE user_id=NEW.candidate_instructor_id AND role='instructor') THEN NEW.instructor_level := 'instructor';
  ELSIF NEW.instructor_level IS NULL OR NEW.instructor_level NOT IN ('instructor','senior_instructor') THEN
    RAISE EXCEPTION 'Select the external candidate instructor level';
  END IF;
  IF NEW.flight_log_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.flight_logs f WHERE f.id=NEW.flight_log_id
    AND f.student_id=NEW.candidate_instructor_id AND f.instructor_id=NEW.examiner_cfi_id
    AND f.booking_id IS NOT DISTINCT FROM NEW.booking_id
  ) THEN RAISE EXCEPTION 'The linked flight must belong to this candidate and reviewer'; END IF;
  NEW.updated_at := now();

  IF NEW.status IN ('completed', 'remedial_required') THEN
    IF NEW.check_date > CURRENT_DATE THEN
      RAISE EXCEPTION 'An instructor check cannot be completed with a future date';
    END IF;
    IF NOT NEW.medical_sighted THEN
      RAISE EXCEPTION 'A current approved instructor medical must be sighted before completion';
    END IF;
    IF NOT NEW.emergency_control_plan_confirmed THEN
      RAISE EXCEPTION 'The real-emergency control plan must be confirmed before completion';
    END IF;
    IF btrim(NEW.briefing_lesson) = '' THEN
      RAISE EXCEPTION 'The examiner-nominated briefing lesson is required';
    END IF;
    IF jsonb_typeof(NEW.checklist) <> 'array' THEN
      RAISE EXCEPTION 'The CFI/DCFI checklist must be a JSON array';
    END IF;

    -- Renewals still require every required evidence item. S&P checks allow
    -- Not assessed because not every area must be sampled at every check.
    IF NEW.check_type <> 'sp_check' THEN
      SELECT count(*) INTO v_missing_required
      FROM public.instructor_compliance_course_items required_item
      WHERE required_item.course_id = NEW.course_id
        AND required_item.required
        AND NEW.instructor_level = ANY(required_item.applicable_levels)
        AND NEW.check_type = ANY(required_item.applicable_check_types)
        AND NOT EXISTS (
          SELECT 1
          FROM jsonb_array_elements(NEW.checklist) result
          WHERE result->>'itemId' = required_item.id::text
            AND result->>'result' IN ('satisfactory', 'unsatisfactory')
        );

      IF v_missing_required > 0 THEN
        RAISE EXCEPTION '% required CFI/DCFI checklist items have not been assessed', v_missing_required;
      END IF;
    END IF;

    SELECT count(*) INTO v_unsatisfactory
    FROM jsonb_array_elements(NEW.checklist) result
    WHERE result->>'result' = 'unsatisfactory';

    -- Derive both fields on the server so a client cannot accidentally grant
    -- currency when any item has been marked Needs attention.
    IF v_unsatisfactory > 0 THEN
      NEW.outcome := 'unsatisfactory';
      NEW.status := 'remedial_required';
    ELSE
      NEW.outcome := 'satisfactory';
      NEW.status := 'completed';
    END IF;

    IF v_unsatisfactory > 0 AND btrim(coalesce(NEW.development_plan, '')) = '' THEN
      RAISE EXCEPTION 'A development or remedial plan is required for an unsatisfactory check';
    END IF;
    IF NEW.check_type <> 'sp_check' AND NEW.outcome = 'satisfactory' AND NEW.flight_minutes < 60 THEN
      RAISE EXCEPTION 'A satisfactory instructor renewal or initial issue must record at least 60 minutes in flight';
    END IF;
    IF NOT NEW.logbook_entries_confirmed THEN
      RAISE EXCEPTION 'Confirm the result was entered in both the candidate and CFI/DCFI logbooks';
    END IF;
    IF NEW.check_type = 'renewal' AND NEW.raaus_form_path IS NULL THEN
      RAISE EXCEPTION 'The completed current RAAus instructor renewal form must be attached';
    END IF;
    IF NEW.check_type = 'renewal'
       AND NEW.outcome = 'satisfactory'
       AND NOT NEW.authority_submission_confirmed THEN
      RAISE EXCEPTION 'Confirm the completed renewal was supplied to RAAus for processing';
    END IF;

    NEW.completed_at := COALESCE(NEW.completed_at, now());
    IF NEW.outcome = 'satisfactory' THEN
      NEW.next_sp_check_due := NEW.check_date + CASE
        WHEN NEW.instructor_level = 'senior_instructor' THEN INTERVAL '12 months'
        ELSE INTERVAL '90 days'
      END;

      IF NEW.check_type = 'renewal' THEN
        SELECT max(record.next_renewal_due)
        INTO v_previous_renewal_due
        FROM public.instructor_compliance_records record
        WHERE record.candidate_instructor_id = NEW.candidate_instructor_id
          AND record.id <> NEW.id
          AND record.status = 'completed'
          AND record.outcome = 'satisfactory'
          AND record.voided_at IS NULL
          AND record.next_renewal_due IS NOT NULL;

        NEW.next_renewal_due := CASE
          WHEN v_previous_renewal_due IS NOT NULL
            AND NEW.check_date BETWEEN v_previous_renewal_due - 90
                                   AND v_previous_renewal_due + 90
            THEN (v_previous_renewal_due + INTERVAL '2 years')::date
          ELSE (NEW.check_date + INTERVAL '2 years')::date
        END;
      END IF;
    ELSE
      NEW.next_sp_check_due := NEW.check_date;
      NEW.next_renewal_due := NULL;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION private.validate_instructor_compliance_checklist()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_expected_items integer := 0;
  v_invalid_items integer := 0;
  v_effective_level text;
BEGIN
  IF NEW.status NOT IN ('completed', 'remedial_required') THEN
    RETURN NEW;
  END IF;

  IF jsonb_typeof(NEW.checklist) <> 'array' THEN
    RAISE EXCEPTION 'The CFI/DCFI checklist must be a JSON array';
  END IF;

  v_effective_level := CASE WHEN EXISTS (SELECT 1 FROM public.user_roles WHERE user_id=NEW.candidate_instructor_id AND role='senior_instructor') THEN 'senior_instructor' WHEN EXISTS (SELECT 1 FROM public.user_roles WHERE user_id=NEW.candidate_instructor_id AND role='instructor') THEN 'instructor' ELSE NEW.instructor_level END;

  SELECT count(*)
  INTO v_expected_items
  FROM public.instructor_compliance_course_items course_item
  WHERE course_item.course_id = NEW.course_id
    AND v_effective_level = ANY(course_item.applicable_levels)
    AND NEW.check_type = ANY(course_item.applicable_check_types);

  IF v_expected_items = 0 THEN
    RAISE EXCEPTION 'The selected instructor review form has no applicable checklist items';
  END IF;

  IF jsonb_array_length(NEW.checklist) <> v_expected_items THEN
    RAISE EXCEPTION 'The CFI/DCFI checklist must contain every applicable item exactly once';
  END IF;

  SELECT count(*)
  INTO v_invalid_items
  FROM public.instructor_compliance_course_items course_item
  WHERE course_item.course_id = NEW.course_id
    AND v_effective_level = ANY(course_item.applicable_levels)
    AND NEW.check_type = ANY(course_item.applicable_check_types)
    AND (
      SELECT count(*)
      FROM jsonb_array_elements(NEW.checklist) checklist_item
      WHERE checklist_item->>'itemId' = course_item.id::text
        AND checklist_item->>'result' IN (
          'not_assessed',
          'satisfactory',
          'unsatisfactory'
        )
    ) <> 1;

  IF v_invalid_items > 0 THEN
    RAISE EXCEPTION 'Every applicable CFI/DCFI checklist item needs one valid result';
  END IF;

  RETURN NEW;
END;
$function$;

drop policy if exists "CFIs can upload instructor compliance forms" on storage.objects;
create policy "CFIs can upload instructor compliance forms" on storage.objects for insert to authenticated
with check (bucket_id='instructor-compliance-forms' and public.current_user_is_cfi()
and exists(select 1 from public.users u where u.id::text=(storage.foldername(objects.name))[1]
and coalesce(u.is_active,true) and coalesce(u.portal_access_scope,'full')='full'));
drop policy if exists "CFIs can update instructor compliance forms" on storage.objects;
create policy "CFIs can update instructor compliance forms" on storage.objects for update to authenticated
using(bucket_id='instructor-compliance-forms' and public.current_user_is_cfi())
with check(bucket_id='instructor-compliance-forms' and public.current_user_is_cfi()
and exists(select 1 from public.users u where u.id::text=(storage.foldername(objects.name))[1]
and coalesce(u.is_active,true) and coalesce(u.portal_access_scope,'full')='full'));

