-- Lifetime experience is required for initial RPC tests, not XC endorsement tests.
-- The separate XC guard continues to require navigation dual/solo hours, school and route.
CREATE OR REPLACE FUNCTION public.validate_flight_review_completion()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  config jsonb := coalesce(new.template_snapshot->'review_configuration', '{}'::jsonb);
  minimum_ground integer := coalesce((config->>'minimum_ground_minutes')::integer, 0);
  minimum_flight integer := coalesce((config->>'minimum_flight_minutes')::integer, 0);
  validity_months integer := coalesce((config->>'validity_months')::integer, 0);
  missing_required integer;
  evidence_type text;
  rpc_endorsements jsonb;
begin
  if new.status = 'completed' and old.status is distinct from 'completed' then
    select count(*) into missing_required
    from public.flight_review_record_items item
    where item.review_record_id = new.id
      and item.required
      and item.result <> 'satisfactory';

    if missing_required > 0 then
      raise exception '% required review items have not been assessed as satisfactory', missing_required;
    end if;
    if new.completion_date is null then
      raise exception 'Completion date is required';
    end if;
    if nullif(trim(new.reviewer_sign_name), '') is null or new.reviewer_sign_at is null then
      raise exception 'Reviewer signature is required';
    end if;
    if coalesce((config->>'requires_reviewer_summary')::boolean, false)
       and nullif(trim(new.reviewer_summary), '') is null then
      raise exception 'Examiner notes and outcome summary are required';
    end if;
    if (new.ground_minutes < minimum_ground or new.flight_minutes < minimum_flight)
       and nullif(trim(new.minimums_override_reason), '') is null then
      raise exception 'Review duration is below the template minimum; record an override reason';
    end if;
    if (new.review_type = 'raaus_bfr'
        or coalesce((config->>'requires_logbook_confirmation')::boolean, false))
       and not new.logbook_entry_confirmed then
      raise exception 'The candidate logbook entry must be confirmed';
    end if;
    if (new.review_type = 'raaus_bfr'
        or coalesce((config->>'requires_authority_submission_confirmation')::boolean, false))
       and not new.authority_submission_confirmed then
      raise exception 'The RAAus form submission must be confirmed';
    end if;

    rpc_endorsements := new.assessment_details->'endorsementsSought';
    if new.review_type in ('raaus_rpc_flight_test','raaus_cross_country_flight_test') and (
      nullif(trim(new.assessment_details->>'applicantMembershipNumber'), '') is null
      or nullif(trim(new.assessment_details->>'applicantMembershipExpiry'), '') is null
      or (new.review_type = 'raaus_rpc_flight_test' and (
        nullif(trim(new.assessment_details->>'totalFlightHours'), '') is null
        or nullif(trim(new.assessment_details->>'dualFlightHours'), '') is null
        or nullif(trim(new.assessment_details->>'commandFlightHours'), '') is null
        or nullif(trim(new.assessment_details->>'raausFlightHours'), '') is null
      ))
      or rpc_endorsements is null
      or (jsonb_typeof(rpc_endorsements) = 'array' and jsonb_array_length(rpc_endorsements) = 0)
      or (jsonb_typeof(rpc_endorsements) = 'string' and nullif(trim(new.assessment_details->>'endorsementsSought'), '') is null)
    ) then
      if new.review_type = 'raaus_cross_country_flight_test' then
        raise exception 'Complete the RAAus applicant membership and endorsement details';
      end if;
      raise exception 'Complete the RAAus applicant and aeronautical experience details';
    end if;

    for evidence_type in
      select jsonb_array_elements_text(coalesce(config->'required_evidence', '[]'::jsonb))
    loop
      if not exists (
        select 1 from public.flight_review_attachments attachment
        where attachment.review_record_id = new.id
          and attachment.category = evidence_type
      ) then
        raise exception 'Required evidence is missing: %', evidence_type;
      end if;
    end loop;

    if validity_months > 0 and new.next_review_due is null then
      new.next_review_due := new.completion_date + make_interval(months => validity_months);
    end if;
  end if;
  return new;
end
$function$;

select private.assert_function_permission_manifest();


notify pgrst,'reload schema';
