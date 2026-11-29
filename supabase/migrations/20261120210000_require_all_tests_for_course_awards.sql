-- Keep database awards aligned with the course completion display.
DO $migration$
DECLARE definition text;
BEGIN
  definition := pg_get_functiondef('private.complete_course_after_passed_flight_test()'::regprocedure);
  IF position('  completion_timestamp := coalesce(' in definition) = 0 THEN
    RAISE EXCEPTION 'Course completion function changed; review before patching';
  END IF;
  definition := replace(definition, '  completion_timestamp := coalesce(', $guard$
  -- Serialize awards for this student, including simultaneous passes in courses
  -- that grant the same licence. Repeated submissions retain existing awards.
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.student_id::text, 2100));
  IF EXISTS (
    SELECT 1 FROM public.training_lessons required_test
    WHERE required_test.course_id = NEW.course_id AND required_test.is_flight_test
      AND NOT EXISTS (
        SELECT 1 FROM public.training_records passed
        WHERE passed.student_id = NEW.student_id
          AND passed.course_id = NEW.course_id
          AND passed.lesson_id = required_test.id
          AND passed.status IN ('submitted', 'locked')
          AND passed.flight_review_result = 'pass'
      )
  ) THEN RETURN NEW; END IF;

  completion_timestamp := coalesce($guard$);
  EXECUTE definition;
END $migration$;

UPDATE public.training_courses
SET completion_licence_enabled = true, last_updated = now()
WHERE title = 'RAAus RPC Conversion - Licensed Aeroplane Pilots (Group A)'
  AND completion_licence_type = 'RAAus Pilot Certificate'
  AND NOT completion_licence_enabled;

NOTIFY pgrst, 'reload schema';
