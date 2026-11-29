CREATE OR REPLACE FUNCTION public.queue_xero_contact_sync_on_user_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  settings_row public.xero_sync_settings%ROWTYPE;
  should_queue boolean := false;
  reason text := null;
BEGIN
  IF NOT COALESCE((SELECT billing_actions_enabled FROM public.financial_operation_controls WHERE id=true),false) THEN
    RETURN NEW;
  END IF;
  SELECT * INTO settings_row
  FROM public.xero_sync_settings
  WHERE id = true;

  IF TG_OP = 'INSERT' AND COALESCE(settings_row.create_contacts, true) IS TRUE THEN
    should_queue := true;
    reason := 'new_member_created';
  ELSIF TG_OP = 'UPDATE'
    AND NEW.xero_contact_id IS NOT NULL
    AND (
      NEW.email IS DISTINCT FROM OLD.email
      OR NEW.name IS DISTINCT FROM OLD.name
      OR NEW.phone IS DISTINCT FROM OLD.phone
      OR NEW.mobile_phone IS DISTINCT FROM OLD.mobile_phone
      OR NEW.address IS DISTINCT FROM OLD.address
    )
  THEN
    should_queue := true;
    reason := 'linked_member_profile_changed';
  END IF;

  IF should_queue THEN
    INSERT INTO public.xero_sync_queue(entity_type, entity_id, action, status, priority, payload)
    VALUES (
      'contact',
      NEW.id,
      'upsert_contact',
      'pending',
      50,
      jsonb_build_object(
        'reason', reason,
        'previous_email', CASE WHEN TG_OP = 'UPDATE' THEN OLD.email ELSE NULL END,
        'new_email', NEW.email
      )
    )
    ON CONFLICT (entity_type, entity_id, action)
    WHERE status IN ('pending', 'processing')
    DO UPDATE SET
      payload = public.xero_sync_queue.payload || EXCLUDED.payload,
      updated_at = now(),
      next_attempt_at = now();

    NEW.xero_contact_sync_status := 'queued';
    NEW.xero_contact_sync_error := NULL;
  END IF;

  RETURN NEW;
END;
$function$
