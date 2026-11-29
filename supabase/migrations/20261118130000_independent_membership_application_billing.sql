-- Application submission is separately authorised from flight billing.
-- Preserve it when administrators pause or enable flight billing.
do $$
declare definition text;
begin
 definition:=pg_get_functiondef('public.set_flight_billing_enabled(boolean)'::regprocedure);
 if position('renewal_automation_enabled=false,application_invoicing_enabled=false' in definition)=0 then
  raise exception 'Unexpected flight billing control definition';
 end if;
 definition:=replace(definition,'renewal_automation_enabled=false,application_invoicing_enabled=false','renewal_automation_enabled=false');
 execute definition;

 -- Both the existing-account form and the public join form must serialize
 -- submissions before checking for an existing application/membership.
 select pg_get_functiondef(oid) into strict definition from pg_proc
 where pronamespace='public'::regnamespace and proname='submit_membership_application';
 if position('  if exists (select 1 from public.membership_applications' in definition)=0 then
  raise exception 'Unexpected membership submission definition';
 end if;
 definition:=replace(definition,'  if exists (select 1 from public.membership_applications',
  '  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text,0));' || chr(10) ||
  '  if exists (select 1 from public.membership_applications');
 execute definition;
end $$;

-- Only future submissions are queued; do not backfill historical applications.
update public.membership_settings set application_invoicing_enabled=true where id=true;
