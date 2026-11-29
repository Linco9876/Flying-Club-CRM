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
SET LOCAL session_replication_role = replica;
INSERT INTO training_lessons SELECT (jsonb_populate_record(null::training_lessons,to_jsonb(l)||jsonb_build_object('id',gen_random_uuid(),'name','Additional required test fixture','sort_order',999))).* FROM training_lessons l WHERE l.is_flight_test;
SET LOCAL session_replication_role = origin;
INSERT INTO award_test_records SELECT * FROM training_records WHERE comments='Rollback award fixture';
DO $$ BEGIN
IF EXISTS(SELECT 1 FROM student_course_enrolments WHERE student_id='0c319c99-bcb8-47ac-8e28-f483d2ed1744' AND status='completed') OR EXISTS(SELECT 1 FROM licences WHERE student_id='0c319c99-bcb8-47ac-8e28-f483d2ed1744') OR EXISTS(SELECT 1 FROM endorsements WHERE student_id='0c319c99-bcb8-47ac-8e28-f483d2ed1744') THEN RAISE EXCEPTION 'Additional required test bypassed'; END IF;
END $$;
SELECT 'PASS: outstanding second required test blocks completion and awards for every flight-test course' result;
ROLLBACK;
