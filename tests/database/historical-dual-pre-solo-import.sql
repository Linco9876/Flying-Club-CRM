-- Run against the seeded local portal beta. The test rolls back its fixtures.
begin;
set local timezone = 'Australia/Melbourne';

do $test$
declare
  actor_id uuid;
  student_id uuid;
  course_id uuid;
  lesson_id uuid;
  deficiency_id uuid;
  record_id uuid;
  batch_id uuid;
  lesson_date date := (now() at time zone 'Australia/Melbourne')::date - 30;
  source_row jsonb;
  response jsonb;
  attempt record;
begin
  select id into strict actor_id from public.users where email = 'admin@bfc-beta.test';
  select id into strict student_id from public.users where email = 'student@bfc-beta.test';
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', actor_id, 'role', 'authenticated', 'aal', 'aal2',
    'app_metadata', jsonb_build_object('roles', jsonb_build_array('admin'))
  )::text, true);

  insert into public.training_courses (title, version, status, created_by)
  values ('Historical dual lesson import test', '1.0.0', 'published', actor_id)
  returning id into course_id;
  insert into public.training_lessons (course_id, name, is_flight_test)
  values (course_id, 'Circuit Consolidation and Supervised Solo', false)
  returning id into lesson_id;
  insert into public.training_deficiencies (student_id, course_id, stage, description, client_reference, created_by)
  values (student_id, course_id, 'pre_solo', 'Test deficiency remains open', gen_random_uuid(), actor_id)
  returning id into deficiency_id;

  source_row := jsonb_build_object(
    'source_row', 2, 'student_portal_id', student_id, 'course_id', course_id,
    'course_version', '1.0.0', 'lesson_id', lesson_id, 'date', lesson_date,
    'dual_time_min', 60, 'solo_time_min', 0, 'instructor_name', 'Historical instructor',
    'source_reference', 'Historical dual lesson test', 'aircraft_registration', '24-9001',
    'notes', 'Verified historical dual tuition.'
  );
  response := public.process_student_course_record_import(student_id, course_id, '1.0.0', 'lesson',
    'Historical dual lesson test', jsonb_build_array(source_row), true, false);
  if response->>'imported_rows' is distinct from '1' then
    raise exception 'Verified historical dual lesson did not import: %', response;
  end if;
  batch_id := (response->>'batch_id')::uuid;
  select id into strict record_id from public.training_records record
  where record.import_batch_id = batch_id and record.status = 'locked' and record.solo_time_min = 0;
  if exists (select 1 from public.training_record_acknowledgement_tokens where training_record_id = record_id) then
    raise exception 'Historical lesson created an acknowledgement token';
  end if;

  for attempt in select * from (values
    ('Historical solo import', jsonb_build_object('solo_time_min', 5), false),
    ('Same-day dual import', jsonb_build_object('date', (now() at time zone 'Australia/Melbourne')::date), false),
    ('Dual import requesting acknowledgement', '{}'::jsonb, true)
  ) as cases(label, fields, request_ack) loop
    begin
      perform public.process_student_course_record_import(student_id, course_id, '1.0.0', 'lesson',
        attempt.label, jsonb_build_array(source_row || attempt.fields || jsonb_build_object('source_reference', attempt.label, 'notes', attempt.label)),
        true, attempt.request_ack);
      raise exception 'Unexpected import accepted: %', attempt.label;
    exception when raise_exception then
      if sqlerrm not like '%open pre-solo%deficienc%' then raise; end if;
    end;
  end loop;

  begin
    insert into public.training_records (student_id, instructor_id, course_id, lesson_id, date, status, comments, dual_time_min, solo_time_min)
    values (student_id, actor_id, course_id, lesson_id, lesson_date, 'submitted', 'Live solo lesson', 30, 15);
    raise exception 'Ordinary solo sign-off was accepted';
  exception when raise_exception then
    if sqlerrm not like '%open pre-solo%deficienc%' then raise; end if;
  end;

  begin
    insert into public.training_records (student_id, instructor_id, course_id, lesson_id, date, status, comments, dual_time_min, solo_time_min,
      record_origin, import_batch_id, imported_by, import_source_row, source_reference)
    values (student_id, actor_id, course_id, lesson_id, lesson_date, 'locked', 'Reused historical import batch', 60, 0,
      'csv_import', batch_id, actor_id, 3, 'Reused import batch test');
    raise exception 'A previously completed batch was accepted outside the importer';
  exception when raise_exception then
    if sqlerrm not like '%open pre-solo%deficienc%' then raise; end if;
  end;

  begin
    update public.training_records set solo_time_min = 10 where id = record_id;
    raise exception 'Adding solo time to the historical lesson was accepted';
  exception when raise_exception then
    if sqlerrm not like '%open pre-solo%deficienc%' then raise; end if;
  end;

  if not exists (select 1 from public.training_deficiencies where id = deficiency_id and status = 'open') then
    raise exception 'Pre-solo deficiency was cleared by import';
  end if;
end;
$test$;

select 'Historical dual import allowed. Solo, same-day, unverified, and acknowledgement-requesting writes blocked.' as result;
rollback;
