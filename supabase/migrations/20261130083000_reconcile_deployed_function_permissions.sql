-- Record the existing execution grants for RPCs deployed before the migration history was reconciled.
insert into private.function_permission_manifest
  (signature, function_name, classification, allowed_roles, security_definer, fixed_search_path, rationale, reviewed_at)
values
  ('public.attach_membership_application_invoice(p_application_id uuid)', 'attach_membership_application_invoice', 'service_worker', array['service_role']::text[], true, true, 'Service worker links an application invoice to the approved membership.', current_date),
  ('public.audit_instructor_setup()', 'audit_instructor_setup', 'trigger_internal', array[]::text[], true, true, 'Database trigger records instructor setup changes.', current_date),
  ('public.can_access_safety_report_files(p_report_id uuid)', 'can_access_safety_report_files', 'authenticated_self_service', array['authenticated', 'service_role']::text[], true, true, 'Checks the caller''s access to the selected safety report before returning file access.', current_date),
  ('public.claim_training_acknowledgement_email(p_record_id uuid, p_actor_id uuid, p_token_hash text, p_metadata jsonb, p_resend boolean)', 'claim_training_acknowledgement_email', 'service_worker', array['service_role']::text[], true, true, 'Service worker serialises initial acknowledgements and resends.', current_date),
  ('public.copy_duplicated_aircraft_check_types()', 'copy_duplicated_aircraft_check_types', 'trigger_internal', array[]::text[], false, true, 'Database trigger copies maintenance check types without their due values.', current_date),
  ('public.invoke_membership_application_worker()', 'invoke_membership_application_worker', 'service_worker', array['service_role']::text[], true, true, 'Service worker dispatches the membership application invoice queue.', current_date),
  ('public.kick_membership_application_worker()', 'kick_membership_application_worker', 'trigger_internal', array[]::text[], true, true, 'Database trigger prompts the application invoice queue.', current_date),
  ('public.list_visible_safety_reports()', 'list_visible_safety_reports', 'authenticated_self_service', array['authenticated', 'service_role']::text[], true, true, 'Lists safety reports visible to the caller with reporter identity protections.', current_date),
  ('public.membership_application_quote(p_class_code text, p_donation numeric)', 'membership_application_quote', 'authenticated_self_service', array['authenticated', 'service_role']::text[], true, true, 'Quotes the selected membership and any scholarship donation.', current_date),
  ('public.merge_verified_portal_guest_history(p_user_id uuid)', 'merge_verified_portal_guest_history', 'service_worker', array['service_role']::text[], true, true, 'Service worker merges verified visitor history for the account.', current_date),
  ('public.prepare_new_instructor_setup()', 'prepare_new_instructor_setup', 'trigger_internal', array[]::text[], true, true, 'Database trigger initialises instructor setup for new roles.', current_date),
  ('public.prevent_shared_aircraft_tracking_option()', 'prevent_shared_aircraft_tracking_option', 'trigger_internal', array[]::text[], true, true, 'Database trigger prevents duplicate aircraft income tracking options.', current_date),
  ('public.queue_submitted_membership_invoice()', 'queue_submitted_membership_invoice', 'trigger_internal', array[]::text[], true, true, 'Database trigger records a pending invoice for a submitted application.', current_date),
  ('public.quote_booking_cancellation_fee(p_booking_id uuid, p_reason_id uuid)', 'quote_booking_cancellation_fee', 'authenticated_self_service', array['authenticated']::text[], true, true, 'Quotes the fee for a booking the caller can cancel.', current_date),
  ('public.safety_report_upload_delivery(p_report_id uuid, p_pending boolean)', 'safety_report_upload_delivery', 'authenticated_self_service', array['authenticated', 'service_role']::text[], true, true, 'Changes attachment delivery readiness for a report the caller can access.', current_date),
  ('public.save_instructor_setup(p_user_id uuid, p_details jsonb)', 'save_instructor_setup', 'staff_aal2', array['authenticated']::text[], true, true, 'Admin-authorised compatibility RPC for instructor setup.', current_date),
  ('public.submit_membership_application_with_invoice(p_application jsonb)', 'submit_membership_application_with_invoice', 'authenticated_self_service', array['authenticated', 'service_role']::text[], true, true, 'Submits the caller''s application and records its invoice request.', current_date),
  ('public.supervisor_roster_available_for_slot(p_instructor_id uuid, p_start_time timestamp with time zone, p_end_time timestamp with time zone)', 'supervisor_roster_available_for_slot', 'authenticated_self_service', array['authenticated', 'service_role']::text[], true, true, 'Checks instructor roster availability for a proposed supervision slot.', current_date)
on conflict (signature) do update
set classification = excluded.classification,
    allowed_roles = excluded.allowed_roles,
    security_definer = excluded.security_definer,
    fixed_search_path = excluded.fixed_search_path,
    rationale = excluded.rationale,
    reviewed_at = excluded.reviewed_at;

select private.assert_function_permission_manifest();
