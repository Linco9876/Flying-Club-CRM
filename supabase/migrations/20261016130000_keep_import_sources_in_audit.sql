-- Imported lesson prose stays readable; source payloads remain in the import
-- rows, canonical Goboko registry, immutable provenance fields and record audit.
create or replace function private.clean_imported_lesson_comments(p_comments text)
returns text language plpgsql immutable set search_path = pg_catalog as $$
declare cleaned text := p_comments; marker text; pos integer;
begin
  if cleaned is null then return null; end if;
  foreach marker in array array[
    E'\n\nLegacy lesson:', E'\n\nLegacy evidence (',
    E'\n\nLegacy source:', E'\n\nGoboko source:',
    E'\n\nIndividual Goboko entry replacing'
  ] loop
    pos := strpos(cleaned, marker);
    if pos > 0 then cleaned := rtrim(substr(cleaned, 1, pos - 1)); end if;
  end loop;
  cleaned := replace(cleaned,
    'Refer to paper record. Date, lesson, dual flight time, aircraft, instructor and Goboko booking ID supplied by administrator. No grades inferred.',
    'Refer to paper record.');
  cleaned := replace(cleaned,
    'Circuits. Pre-solo assessments recorded as S on administrator instruction. Refer to paper record.',
    'Circuits. Refer to paper record.');
  return cleaned;
end;
$$;

create or replace function private.preserve_import_source_comments()
returns trigger language plpgsql security definer
set search_path = pg_catalog, public, private as $$
declare original_comments text; cleaned text; capture boolean;
begin
  if new.record_origin <> 'csv_import' then return new; end if;
  original_comments := new.comments;
  cleaned := private.clean_imported_lesson_comments(original_comments);
  capture := tg_op = 'INSERT';
  if tg_op = 'UPDATE' then
    capture := new.goboko_booking_id is distinct from old.goboko_booking_id
      or new.source_reference is distinct from old.source_reference
      or new.source_organisation is distinct from old.source_organisation;
  end if;
  if capture or cleaned is distinct from original_comments then
    new.audit_log := coalesce(new.audit_log, '[]'::jsonb) || jsonb_build_array(
      public.training_record_audit_entry('import_source_preserved', jsonb_build_object(
        'originalComments', original_comments,
        'cleanedComments', cleaned,
        'gobokoBookingId', new.goboko_booking_id,
        'sourceReference', new.source_reference,
        'sourceOrganisation', new.source_organisation,
        'sourceInstructorName', new.source_instructor_name,
        'importBatchId', new.import_batch_id,
        'importSourceRow', new.import_source_row
      )));
  end if;
  new.comments := cleaned;
  return new;
end;
$$;

revoke all on function private.clean_imported_lesson_comments(text) from public, anon, authenticated;
revoke all on function private.preserve_import_source_comments() from public, anon, authenticated;

create trigger zzz_preserve_import_source_comments
before insert or update of comments, goboko_booking_id, source_reference, source_organisation
on public.training_records for each row
execute function private.preserve_import_source_comments();

-- Recheck all imported students; the trigger archives anything it removes.
update public.training_records
set comments = comments
where record_origin = 'csv_import'
  and comments is distinct from private.clean_imported_lesson_comments(comments);
