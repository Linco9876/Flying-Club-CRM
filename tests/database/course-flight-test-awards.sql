-- Exercise the production award trigger with isolated inputs. All writes roll back.
BEGIN;
SET LOCAL session_replication_role = replica;
CREATE TEMP TABLE award_test_records AS SELECT * FROM public.training_records WHERE false;
CREATE TEMP TABLE award_test_courses AS
SELECT c.*, l.id AS test_lesson_id FROM public.training_courses c
JOIN public.training_lessons l ON l.course_id=c.id AND l.is_flight_test;
-- Only this transaction sees these fixtures; no communications are sent.
DELETE FROM public.student_course_enrolments WHERE student_id='0c319c99-bcb8-47ac-8e28-f483d2ed1744';
DELETE FROM public.licences WHERE student_id='0c319c99-bcb8-47ac-8e28-f483d2ed1744';
DELETE FROM public.endorsements WHERE student_id='0c319c99-bcb8-47ac-8e28-f483d2ed1744';
INSERT INTO public.training_records(student_id,instructor_id,date,comments,course_id,lesson_id,status,flight_review_result)
SELECT '0c319c99-bcb8-47ac-8e28-f483d2ed1744','f0b05234-4be9-4791-86be-25a288fb54c3',current_date,'Rollback award fixture',id,test_lesson_id,'submitted','pass'
FROM award_test_courses;
SET LOCAL session_replication_role = origin;
SELECT set_config('request.jwt.claims','{"sub":"f0b05234-4be9-4791-86be-25a288fb54c3","role":"authenticated","aal":"aal2"}',true);
CREATE TRIGGER test_actual_award AFTER INSERT ON award_test_records
FOR EACH ROW EXECUTE FUNCTION private.complete_course_after_passed_flight_test();
DO $test$
DECLARE c record; r public.training_records%rowtype; n integer;
BEGIN
 FOR c IN SELECT * FROM award_test_courses LOOP
  SELECT * INTO r FROM public.training_records WHERE comments='Rollback award fixture' AND course_id=c.id;
  r.status:='draft';
  INSERT INTO award_test_records SELECT r.*;
  r.status:='submitted'; r.flight_review_result:='fail';
  INSERT INTO award_test_records SELECT r.*;
  IF EXISTS(SELECT 1 FROM student_course_enrolments WHERE student_id=r.student_id AND course_id=c.id AND status='completed') THEN RAISE EXCEPTION 'Draft/failed test completed %',c.title; END IF;
  r.flight_review_result:='pass';
  INSERT INTO award_test_records SELECT r.*;
  INSERT INTO award_test_records SELECT r.*;
  IF NOT EXISTS(SELECT 1 FROM student_course_enrolments WHERE student_id=r.student_id AND course_id=c.id AND status='completed' AND completion_source_training_record_id=r.id AND completed_at IS NOT NULL) THEN RAISE EXCEPTION 'Pass did not complete %',c.title; END IF;
  IF c.completion_licence_enabled THEN
    SELECT count(*) INTO n FROM licences WHERE student_id=r.student_id AND type=c.completion_licence_type AND is_active AND verification_status='verified';
    IF n<>1 THEN RAISE EXCEPTION 'Missing/duplicate licence for %',c.title; END IF;
  ELSIF c.completion_endorsement_enabled THEN
    SELECT count(*) INTO n FROM endorsements WHERE student_id=r.student_id AND type=c.completion_endorsement_type AND is_active;
    IF n<>1 THEN RAISE EXCEPTION 'Missing/duplicate endorsement for %',c.title; END IF;
  ELSE RAISE EXCEPTION 'Flight test course has no configured award: %',c.title;
  END IF;
 END LOOP;
END $test$;
SELECT 'PASS: all four courses complete and grant the configured award; drafts/fails do not complete; repeat submissions do not duplicate awards' AS result;
ROLLBACK;
