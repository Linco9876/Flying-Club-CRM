-- Successful PAX checks issue the profile endorsement; evidence uploads are optional.
create or replace function private.issue_pax_review_endorsement()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.review_type <> 'raaus_pax_endorsement' or new.status <> 'completed' then
    return new;
  end if;
  if new.completion_date is null then
    raise exception 'Completion date is required to issue the passenger endorsement';
  end if;

  -- Serialize completions for this pilot, including concurrent review records.
  perform 1 from public.students where id = new.candidate_id for update;
  if not exists (
    select 1 from public.endorsements
    where student_id = new.candidate_id
      and type = 'Passenger Carrying'
      and is_active
      and (expiry_date is null or expiry_date >= new.completion_date)
  ) then
    insert into public.endorsements
      (student_id, type, date_obtained, expiry_date, instructor_id, is_active)
    values
      (new.candidate_id, 'Passenger Carrying', new.completion_date, null,
       new.reviewer_user_id, true);
  end if;
  return new;
end;
$$;
revoke all on function private.issue_pax_review_endorsement() from public, anon, authenticated;

drop trigger if exists issue_pax_review_endorsement on public.flight_review_records;
create trigger issue_pax_review_endorsement
after insert or update of status on public.flight_review_records
for each row execute function private.issue_pax_review_endorsement();

-- Keep examiner confirmations; only remove the mandatory file uploads.
update public.training_courses
set review_configuration = jsonb_set(
      jsonb_set(review_configuration, '{required_evidence}', '[]'::jsonb),
      '{checklist}', (
        select jsonb_agg(
          case when item->>'key' = 'PAX-14' then
            item || jsonb_build_object('guidance',
              'Record the authorised examiner sign-off and applicable RAAus reporting. Supporting uploads are optional. Successful completion automatically adds Passenger Carrying to the pilot profile.')
          else item end order by ord)
        from jsonb_array_elements(review_configuration->'checklist') with ordinality as entry(item, ord)
      )),
    description = 'Standalone Group A/B PAX endorsement assessment for an existing RPC holder. Record actual experience and flight/ground time. No fixed assessment duration is imposed by this template. Supports completion or further training required. Successful completion automatically adds Passenger Carrying to the pilot profile without renewing BFR currency. Supporting uploads are optional.',
    last_updated = now()
where review_configuration->>'review_type' = 'raaus_pax_endorsement';

update public.flight_review_records
set template_snapshot = jsonb_set(
      jsonb_set(template_snapshot, '{review_configuration,required_evidence}', '[]'::jsonb),
      '{review_configuration,checklist}', (
        select jsonb_agg(
          case when item->>'key' = 'PAX-14' then
            item || jsonb_build_object('guidance',
              'Record the authorised examiner sign-off and applicable RAAus reporting. Supporting uploads are optional. Successful completion automatically adds Passenger Carrying to the pilot profile.')
          else item end order by ord)
        from jsonb_array_elements(template_snapshot->'review_configuration'->'checklist') with ordinality as entry(item, ord)
      ))
where review_type = 'raaus_pax_endorsement'
  and status in ('draft', 'in_progress', 'further_training_required');

-- Idempotently reconcile any checks completed before this migration.
update public.flight_review_record_items item
set guidance = 'Record the authorised examiner sign-off and applicable RAAus reporting. Supporting uploads are optional. Successful completion automatically adds Passenger Carrying to the pilot profile.'
from public.flight_review_records review
where item.review_record_id = review.id
  and review.review_type = 'raaus_pax_endorsement'
  and review.status in ('draft', 'in_progress', 'further_training_required')
  and item.template_item_key = 'PAX-14';

update public.flight_review_records set status = status
where review_type = 'raaus_pax_endorsement' and status = 'completed';

