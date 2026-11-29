-- Cancelled forms retain their source and audit trail without blocking replacements.
ALTER TABLE public.flight_review_records
  DROP CONSTRAINT flight_review_records_source_training_record_id_key;
CREATE UNIQUE INDEX flight_review_records_active_source_training_record_key
  ON public.flight_review_records (source_training_record_id)
  WHERE status <> 'cancelled';
COMMENT ON INDEX public.flight_review_records_active_source_training_record_key IS
  'One non-cancelled review per training record; cancelled forms retain their history.';
CREATE OR REPLACE FUNCTION private.sync_course_flight_test_review_record()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_course public.training_courses%rowtype;
  v_lesson public.training_lessons%rowtype;
  v_reviewer_name text;
  v_authority text;
  v_review_type text;
  v_review_status text;
  v_snapshot jsonb;
BEGIN
  IF NEW.flight_review_record_id IS NOT NULL THEN RETURN NEW; END IF;
  IF NEW.status = 'draft'
     OR NOT coalesce(NEW.is_flight_review, false)
     OR NEW.flight_review_result NOT IN ('pass', 'fail') THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_lesson
  FROM public.training_lessons lesson
  WHERE lesson.id = NEW.lesson_id
    AND lesson.course_id = NEW.course_id
    AND lesson.is_flight_test;

  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_course
  FROM public.training_courses course
  WHERE course.id = NEW.course_id;

  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  SELECT nullif(btrim(portal_user.name), '')
  INTO v_reviewer_name
  FROM public.users portal_user
  WHERE portal_user.id = NEW.instructor_id;

  v_authority := CASE
    WHEN concat_ws(' ', v_course.title, v_course.category, v_lesson.name, NEW.flight_review_type)
      ~* '(RAAus|RPC|Pilot Certificate)' THEN 'raaus'
    WHEN concat_ws(' ', v_course.title, v_course.category, v_lesson.name, NEW.flight_review_type)
      ~* '(CASA|RPL|PPL|CPL|ATPL)' THEN 'casa'
    ELSE 'club'
  END;
  v_review_type := CASE
    WHEN v_authority = 'raaus' THEN 'raaus_course_flight_test'
    WHEN v_authority = 'casa' THEN 'casa_course_flight_test'
    ELSE 'course_flight_test'
  END;
  v_review_status := CASE
    WHEN NEW.flight_review_result = 'pass' THEN 'completed'
    ELSE 'further_training_required'
  END;
  v_snapshot := jsonb_build_object(
    'title', concat(v_course.title, ' - ', v_lesson.name),
    'version', v_course.version,
    'course_purpose', 'flight_test',
    'record_origin', 'course_flight_test',
    'course_id', v_course.id,
    'lesson_id', v_lesson.id,
    'review_configuration', jsonb_build_object(
      'review_type', v_review_type,
      'authority', v_authority,
      'outcome_scheme', 'pass_fail',
      'validity_months', 24,
      'resets_flight_review', true,
      'candidate_ack_required', false,
      'allowed_reviewer_roles',
        jsonb_build_array('admin', 'cfi', 'senior_instructor', 'instructor'),
      'required_evidence', '[]'::jsonb,
      'checklist', '[]'::jsonb,
      'requires_reviewer_summary', false,
      'reviewer_summary_label', 'Formal findings or required follow-up'
    ),
    'captured_at', now()
  );

  INSERT INTO public.flight_review_records (
    template_course_id,
    template_snapshot,
    source_training_record_id,
    candidate_id,
    reviewer_user_id,
    booking_id,
    flight_log_id,
    review_type,
    authority,
    status,
    review_date,
    completion_date,
    aircraft_id,
    aircraft_type,
    registration,
    ground_minutes,
    flight_minutes,
    reviewer_summary,
    reviewer_sign_name,
    reviewer_sign_at,
    next_review_due,
    created_by,
    updated_by
  ) VALUES (
    v_course.id,
    v_snapshot,
    NEW.id,
    NEW.student_id,
    NEW.instructor_id,
    NEW.booking_id,
    NEW.flight_log_id,
    v_review_type,
    v_authority,
    v_review_status,
    NEW.date,
    CASE WHEN NEW.flight_review_result = 'pass' THEN NEW.date ELSE NULL END,
    NEW.aircraft_id,
    NEW.aircraft_type,
    NEW.registration,
    0,
    greatest(0, coalesce(NEW.dual_time_min, 0) + coalesce(NEW.solo_time_min, 0)),
    coalesce(NEW.flight_review_notes, ''),
    coalesce(v_reviewer_name, 'Instructor'),
    coalesce(NEW.instructor_sign_timestamp, now()),
    CASE
      WHEN NEW.flight_review_result = 'pass' THEN (NEW.date + interval '2 years')::date
      ELSE NULL
    END,
    NEW.instructor_id,
    NEW.instructor_id
  )
  ON CONFLICT (source_training_record_id) WHERE status <> 'cancelled' DO UPDATE
  SET template_course_id = EXCLUDED.template_course_id,
      template_snapshot = EXCLUDED.template_snapshot,
      candidate_id = EXCLUDED.candidate_id,
      reviewer_user_id = EXCLUDED.reviewer_user_id,
      booking_id = EXCLUDED.booking_id,
      flight_log_id = EXCLUDED.flight_log_id,
      review_type = EXCLUDED.review_type,
      authority = EXCLUDED.authority,
      status = EXCLUDED.status,
      review_date = EXCLUDED.review_date,
      completion_date = EXCLUDED.completion_date,
      aircraft_id = EXCLUDED.aircraft_id,
      aircraft_type = EXCLUDED.aircraft_type,
      registration = EXCLUDED.registration,
      flight_minutes = EXCLUDED.flight_minutes,
      reviewer_summary = EXCLUDED.reviewer_summary,
      reviewer_sign_name = EXCLUDED.reviewer_sign_name,
      reviewer_sign_at = EXCLUDED.reviewer_sign_at,
      next_review_due = EXCLUDED.next_review_due,
      updated_by = EXCLUDED.updated_by,
      updated_at = now()
  WHERE flight_review_records.template_snapshot->>'record_origin' = 'course_flight_test';

  PERFORM public.sync_member_flight_review_from_endorsements(NEW.student_id);
  RETURN NEW;
END;
$function$
;

