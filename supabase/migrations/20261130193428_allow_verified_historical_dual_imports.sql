-- Preserve solo sign-off while recording past, dual-only instruction in a
-- verified import batch. The import workflow owns the batch and its provenance.
create or replace function private.enforce_training_deficiency_gate()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_lesson public.training_lessons%rowtype;
  v_gate_stage text;
  v_open_count integer;
begin
  -- A recorded unsuccessful RPC attempt must remain visible while training is outstanding.
  if new.flight_review_record_id is not null and new.flight_review_result = 'fail' then
    return new;
  end if;
  if new.status = 'draft' or new.student_id is null or new.course_id is null or new.lesson_id is null then
    return new;
  end if;

  select * into v_lesson
  from public.training_lessons
  where id = new.lesson_id and course_id = new.course_id;

  if not found then return new; end if;

  if coalesce(v_lesson.is_flight_test, false) then
    v_gate_stage := 'pre_test';
  elsif concat_ws(' ', v_lesson.name, v_lesson.sequence_title)
      ~* '(^|[^[:alnum:]])(first[[:space:]]+)?solo([^[:alnum:]]|$)'
    and concat_ws(' ', v_lesson.name, v_lesson.sequence_title)
      !~* '(^|[^[:alnum:]])pre[[:space:]-]*solo([^[:alnum:]]|$)'
    and concat_ws(' ', v_lesson.name, v_lesson.sequence_title)
      !~* '(^|[^[:alnum:]])solo[[:space:]-]+(assessment|check|readiness)([^[:alnum:]]|$)' then
    v_gate_stage := 'pre_solo';
  else
    return new;
  end if;

  if v_gate_stage = 'pre_solo'
    and tg_op = 'INSERT'
    and new.status = 'locked'
    and new.record_origin = 'csv_import'
    and new.dual_time_min > 0
    and new.solo_time_min = 0
    and new.date < (now() at time zone 'Australia/Melbourne')::date
    and new.import_source_row >= 2
    and nullif(btrim(new.source_reference), '') is not null
    and exists (
      select 1 from public.student_record_import_batches batch
      where batch.id = new.import_batch_id
        and batch.student_id = new.student_id
        and batch.imported_by = new.imported_by
        and batch.imported_by = auth.uid()
        and batch.record_type = 'lesson'
        and batch.status = 'committed'
        and batch.imported_at = transaction_timestamp()
        and batch.imported_rows = 0
        and not batch.request_student_acknowledgement
    ) then
    return new;
  end if;

  select count(*) into v_open_count
  from public.training_deficiencies deficiency
  where deficiency.student_id = new.student_id
    and deficiency.course_id = new.course_id
    and deficiency.stage = v_gate_stage
    and deficiency.status = 'open';

  if v_open_count > 0 then
    raise exception using
      message = format(
        '%s open %s %s must be marked fixed before this lesson can be submitted',
        v_open_count,
        case v_gate_stage when 'pre_solo' then 'pre-solo' else 'pre-test' end,
        case v_open_count when 1 then 'deficiency' else 'deficiencies' end
      ),
      hint = 'Open an earlier lesson record, mark each addressed deficiency as fixed, and submit that record first.';
  end if;

  return new;
end;
$function$;

-- A subsequent edit adding solo time is subject to the same sign-off check.
drop trigger if exists enforce_training_deficiency_on_solo_time on public.training_records;
create trigger enforce_training_deficiency_on_solo_time
before update of solo_time_min on public.training_records
for each row
when (new.solo_time_min > 0 and new.solo_time_min is distinct from old.solo_time_min)
execute function private.enforce_training_deficiency_gate();
