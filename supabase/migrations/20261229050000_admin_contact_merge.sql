-- An identity correction is not a booking edit, payment or new consent.
-- The ledger is private and append-only through the admin operation. Retain both
-- profile snapshots and the original record IDs so staff can trace every move.
alter table public.users add column is_merged boolean not null default false;
alter table public.users add constraint merged_profiles_are_inactive check (not is_merged or is_active is false);

create table private.contact_merges (
  id uuid primary key,
  kind text not null check(kind in ('user','visitor')),
  kept_id uuid not null,
  removed_id uuid not null,
  actor_id uuid not null,
  merged_at timestamptz not null default now(),
  transaction_id xid8 not null default pg_current_xact_id(),
  before_profiles jsonb not null,
  moved_records jsonb not null,
  preview jsonb not null,
  unique(kind, removed_id),
  check(removed_id <> kept_id)
);
create table private.contact_merge_previews (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null,
  fingerprint bytea not null,
  expires_at timestamptz not null default now() + interval '15 minutes'
);
revoke all on private.contact_merges, private.contact_merge_previews from public, anon, authenticated, service_role;

-- Never let normal profile edits, archive restoration or a stale client
-- reactivate a duplicate. Keep the original login and audit attribution intact.
create function private.protect_merged_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op <> 'INSERT' and old.is_merged then
    raise exception 'This login has been merged. Use the retained account.';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  if new.is_merged and not exists (
    select 1 from private.contact_merges
    where transaction_id = pg_current_xact_id_if_assigned() and removed_id = new.id and kind = 'user'
  ) then raise exception 'Use the admin merge preview.'; end if;
  return new;
end $$;
revoke all on function private.protect_merged_profile() from public,anon,authenticated,service_role;
create trigger protect_merged_profile before insert or update or delete on public.users
for each row execute function private.protect_merged_profile();

-- A checkout or stale calendar tab must not post new history to a closed
-- owner after waiting for the merge lock. Never redirect a payment silently.
create function private.require_open_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := (to_jsonb(new)->>tg_argv[0])::uuid;
  closed boolean;
begin
  if owner_id is null then return new; end if;
  if tg_argv[0]='casual_contact_id' then
    select status='merged' into closed from public.casual_contacts where id=owner_id for key share;
  else
    select is_merged into closed from public.users where id=owner_id for key share;
  end if;
  if closed then raise exception 'This profile has been merged. Refresh and choose the retained profile.'; end if;
  return new;
end $$;
revoke all on function private.require_open_profile() from public,anon,authenticated,service_role;
do $$
declare l record;
begin
  for l in select * from (values
    ('bookings','student_id'),('bookings','casual_contact_id'),('flight_logs','student_id'),
    ('ground_session_logs','student_id'),('flight_charge_shares','payer_id'),('account_transactions','user_id'),
    ('invoices','student_id'),('xero_invoice_portal_payments','user_id'),('membership_provider_payments','user_id'),
    ('membership_application_billing','user_id'),('renewal_orders','member_id'),('students','id')
  ) as owners(rel,col) loop
    execute format('create trigger %I before insert or update of %I on public.%I
      for each row execute function private.require_open_profile(%L)','require_open_'||l.col,l.col,l.rel,l.col);
  end loop;
end $$;

-- During the exact, audited ownership updates below, do not send historical
-- confirmations, reprice flights, reissue credentials or queue Xero writes.
-- Keep FK, unique, tenant, audit and other triggers enabled. The setting alone
-- cannot authorise anything. The trigger condition only exposes whether this
-- transaction has its own ledger row. Ordinary writes skip the subquery.
create function private.contact_merge_in_progress() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.contact_merges where transaction_id = pg_current_xact_id_if_assigned())
$$;
revoke all on function private.contact_merge_in_progress() from public,anon,authenticated,service_role;
grant execute on function private.contact_merge_in_progress() to anon,authenticated,service_role;

do $$
declare
  tr record;
  definition text;
  condition text;
begin
  for tr in
    select g.oid, c.relname, g.tgqual is not null as already_conditional
    from pg_trigger g join pg_class c on c.oid = g.tgrelid join pg_proc p on p.oid = g.tgfoid
    where c.relnamespace = 'public'::regnamespace and not g.tgisinternal and (g.tgtype & 17) = 17
    and (c.relname,p.proname) in (
      ('users','queue_xero_contact_sync_on_user_change'),
      ('bookings','resolve_booking_casual_contact'),
      ('bookings','queue_participant_booking_confirmation'),
      ('bookings','enforce_aircraft_solo_hire_qualifications'),
      ('bookings','enforce_booking_membership_eligibility'),
      ('bookings','enforce_member_active_booking_limit'),
      ('bookings','assess_booking_medicals'),
      ('bookings','require_booking_change_reapproval'),
      ('bookings','notify_booking_change_reapproval'),
      ('bookings','prepare_booking_duty_and_supervision'),
      ('bookings','record_booking_duty_and_supervision'),
      ('bookings','guard_manual_flight_invoice_booking_change'),
      ('bookings','enqueue_integration_event'),
      ('bookings','bind_goboko_booking_identity'),
      ('flight_logs','guard_manual_flight_invoice'),
      ('flight_logs','guard_shared_flight_charge'),
      ('flight_logs','guard_flight_charge_split'),
      ('flight_logs','prepare_scoped_flight_billing'),
      ('flight_logs','queue_xero_flight_invoice_sync'),
      ('flight_logs','queue_scoped_flight_billing'),
      ('flight_logs','queue_xero_voucher_sync_from_flight_log'),
      ('flight_logs','snapshot_aircraft_levies'),
      ('flight_logs','snapshot_external_instructor_log'),
      ('flight_logs','protect_submitted_flight_training_status'),
      ('flight_logs','sync_booking_flight_log_calendar_state'),
      ('flight_logs','sync_duty_segments_after_flight_log_change'),
      ('flight_logs','archive_trial_voucher_account_after_logged_flight'),
      ('ground_session_logs','guard_ground_session_billing'),
      ('account_transactions','queue_xero_verified_payment_sync'),
      ('account_transactions','refresh_split_payment_status'),
      ('account_transactions','guard_shared_flight_receipts'),
      ('account_transactions','guard_split_payment_transaction'),
      ('account_transactions','guard_prepaid_payment_confirmation'),
      ('trial_flight_vouchers','queue_xero_voucher_sync_from_voucher'),
      ('licences','sync_pilot_currency_source'),
      ('licences','handle_licence_role_sync'),
      ('club_memberships','enqueue_integration_event'),
      ('student_course_enrolments','sync_linked_learning_enrolments_for_course'),
      ('training_records','guard_and_audit_training_record_update'),
      ('training_records','sync_course_flight_test_review_record'),
      ('training_records','promote_pilot_after_passed_flight_review'),
      ('training_records','complete_course_after_passed_flight_test'),
      ('training_records','protect_rpc_course_projection'),
      ('training_records','enforce_training_deficiency_gate'),
      ('training_records','protect_student_record_import_provenance'),
      ('student_exam_results','protect_student_record_import_provenance'),
      ('student_matrix_assessments','protect_student_matrix_import_provenance'),
      ('flight_review_records','protect_flight_review_import_provenance'),
      ('flight_review_records','sync_flight_review_record_currency'),
      ('flight_review_records','apply_flight_review_completion'),
      ('flight_review_records','prepare_rpc_review')
    )
    order by c.relname, g.tgname
  loop
    definition := replace(pg_get_triggerdef(tr.oid), 'CREATE TRIGGER ', 'CREATE OR REPLACE TRIGGER ');
    condition := format('CASE WHEN current_setting(''bfc.merge_relation'', true) = %L THEN NOT private.contact_merge_in_progress() ELSE true END',tr.relname);
    if tr.already_conditional then
      definition := replace(definition, ' WHEN (', ' WHEN (' || condition || ' AND ');
    else
      definition := replace(definition, ' EXECUTE FUNCTION ', ' WHEN (' || condition || ') EXECUTE FUNCTION ');
    end if;
    if strpos(definition, condition) = 0 then raise exception 'Unexpected trigger definition on %',tr.relname; end if;
    execute definition;
  end loop;
end $$;

-- Only these ownership references can change. Actors, signed evidence, card
-- mandates, permissions, tokens and raw Xero/Stripe identities stay as recorded.
create function private.contact_merge_links(kind text)
returns table(rel text, col text, category text)
language sql immutable set search_path = '' as $$
  select * from (values
    ('bookings','casual_contact_id','Bookings')
  ) as visitors where kind='visitor'
  union all
  select * from (values
    ('bookings','student_id','Bookings'),
    ('flight_logs','student_id','Flights'),
    ('ground_session_logs','student_id','Ground sessions'),
    ('flight_charge_shares','payer_id','Shared charges'),
    ('account_transactions','user_id','Transactions'),
    ('invoices','student_id','Invoices'),
    ('xero_invoice_portal_payments','user_id','Invoice payments'),
    ('payment_reconciliation_cases','user_id','Payment reviews'),
    ('student_documents','student_id','Documents'),
    ('student_syllabi','student_id','Training'),
    ('student_course_enrolments','student_id','Training'),
    ('student_record_import_batches','student_id','Training'),
    ('student_matrix_assessments','student_id','Training'),
    ('student_exam_results','student_id','Training'),
    ('training_records','student_id','Training'),
    ('training_deficiencies','student_id','Training'),
    ('flight_review_records','candidate_id','Reviews'),
    ('flight_review_attachments','candidate_id','Reviews'),
    ('member_medicals','user_id','Credentials'),
    ('licences','student_id','Credentials'),
    ('endorsements','student_id','Credentials'),
    ('external_logbook_entries','user_id','Logbook'),
    ('logbook_baselines','user_id','Logbook'),
    ('logbook_entry_notes','user_id','Logbook'),
    ('learning_program_enrolments','user_id','Learning'),
    ('learning_step_progress','user_id','Learning'),
    ('casual_contacts','promoted_to_user_id','Past visitor links'),
    ('goboko_booking_imports','student_id','Imports'),
    ('club_memberships','user_id','Memberships'),
    ('membership_applications','user_id','Membership records'),
    ('membership_application_billing','user_id','Membership records'),
    ('membership_change_requests','user_id','Membership records'),
    ('membership_provider_payments','user_id','Membership payments'),
    ('membership_status_events','user_id','Membership records'),
    ('renewal_orders','member_id','Renewal history'),
    ('renewal_exits','member_id','Renewal history'),
    ('trial_flight_vouchers','redeemed_by_user_id','Voucher links'),
    ('trial_flight_vouchers','payer_user_id','Voucher links'),
    ('wix_member_contacts','user_id','Wix links')
  ) as members where kind='user'
$$;
revoke all on function private.contact_merge_links(text) from public,anon,authenticated,service_role;

-- Use the same legacy fallback rules as the pilot file. Select an emergency
-- contact as a unit, never one person's name with someone else's number.
create function private.merge_profile_details(profile jsonb, student public.students)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  emergency jsonb := profile;
begin
  if profile->>'emergency_contact_updated_at' is null and
    nullif(btrim(concat(profile->>'emergency_contact_name',profile->>'emergency_contact_phone',
                        profile->>'emergency_contact_relationship')),'') is null
  then emergency := to_jsonb(student); end if;
  return profile || jsonb_build_object(
    'date_of_birth',case when profile->>'birthdate_updated_at' is null then coalesce(profile->>'date_of_birth',student.date_of_birth::text)
                    else profile->>'date_of_birth' end,
    'occupation',student.occupation,'alternate_phone',student.alternate_phone,
    'emergency_contact_name',emergency->>'emergency_contact_name',
    'emergency_contact_phone',emergency->>'emergency_contact_phone',
    'emergency_contact_relationship',emergency->>'emergency_contact_relationship',
    'emergency_contact',nullif(concat_ws(' · ', nullif(emergency->>'emergency_contact_name',''),
      nullif(emergency->>'emergency_contact_relationship',''),nullif(emergency->>'emergency_contact_phone','')),''));
end $$;
revoke all on function private.merge_profile_details(jsonb,public.students) from public,anon,authenticated,service_role;

create function public.admin_contact_merge(p_request jsonb) returns jsonb
language plpgsql security definer set search_path = pg_catalog,public,pg_temp
set lock_timeout = '3s'
as $$
declare
  actor uuid := auth.uid();
  mode text := p_request->>'action';
  kind text := p_request->>'kind';
  term text := lower(trim(p_request->>'search'));
  dest uuid;
  src uuid;
  preview_id uuid;
  a jsonb;
  b jsonb;
  sa public.students%rowtype;
  sb public.students%rowtype;
  choices jsonb := coalesce(p_request->'choices','{}');
  fields text[] := array['name','phone'];
  field text;
  originals jsonb;
  emergency jsonb;
  picked jsonb := '{}';
  options jsonb := '{}';
  counts jsonb := '{}';
  moved jsonb := '{}';
  versions jsonb := '{}';
  problems text[] := '{}';
  l record;
  ids jsonb;
  revision text;
  original_hashes jsonb := '{}';
  ownership_hash text;
  invoice_count integer;
  affected integer;
  tenant text;
  contact text;
  snapshot jsonb;
  result jsonb;
  digest_value bytea;
  person public.users%rowtype;
  total numeric;
  from_other boolean;
begin
  if actor is null or auth.role() is distinct from 'authenticated'
    or public.current_user_is_admin() is not true or auth.jwt()->>'aal' is distinct from 'aal2'
    or not exists (select 1 from public.users where id=actor and is_active and not is_merged)
  then raise exception 'Sign in as an administrator with two-step verification to merge profiles.'; end if;

  if kind is null or kind not in ('user','visitor') or mode is null or mode not in ('search','preview','confirm')
  then raise exception 'Choose two visitors or two portal users.'; end if;

  if mode='search' then
    if term is null or length(term) not between 2 and 120 then return '[]'; end if;
    return (
      select coalesce(jsonb_agg(to_jsonb(matches)), '[]'::jsonb) from (
        select * from (
          select id,name,email,coalesce(mobile_phone,phone) phone,is_active active,role,created_at
          from public.users where kind='user' and portal_access_scope='full' and not is_merged and id<>actor
          union all
          select id,name,email,phone,true,'visitor',created_at
          from public.casual_contacts where kind='visitor' and status='active' and promoted_to_user_id is null
        ) candidates
        where strpos(lower(name),term)>0 or strpos(lower(email),term)>0 or
          (term ~ '^[0-9+() .-]+$' and term ~ '[0-9]' and strpos(regexp_replace(phone,'[^0-9]','','g'),regexp_replace(term,'[^0-9]','','g'))>0)
        order by lower(name),created_at,id limit 25
      ) matches
    );
  end if;

  dest := (p_request->>'keepId')::uuid;
  src := (p_request->>'otherId')::uuid;
  if src is null or dest is null or src=dest or actor in (src,dest)
  then raise exception 'Select two different profiles other than your own.'; end if;

  -- Always lock in ID order. Confirm rebuilds the entire preview from these
  -- locked rows, including ownership and version of every linked record.
  if kind='visitor' then
    perform 1 from public.casual_contacts where id in (dest,src) order by id for update;
    select to_jsonb(c) into a from public.casual_contacts c where id=dest and status='active' and promoted_to_user_id is null;
    select to_jsonb(c) into b from public.casual_contacts c where id=src and status='active' and promoted_to_user_id is null;
    fields := array['name','email','phone'];
    originals := jsonb_build_array(a,b);
  else
    perform 1 from public.users where id in (dest,src) order by id for update;
    select to_jsonb(u) into a from public.users u where id=dest and portal_access_scope='full' and not is_merged;
    select to_jsonb(u) into b from public.users u where id=src and portal_access_scope='full' and not is_merged;
    if (a->>'is_active')::boolean is not true then problems := array_append(problems,'Choose an active login to keep.'); end if;
    if exists (select 1 from public.users where id=src and (role not in ('student','pilot') or is_senior_instructor))
      or exists (select 1 from public.user_roles where user_id=src and role not in ('student','pilot'))
    then problems := array_append(problems,'Keep the staff login. A staff account cannot be closed by merging profiles.'); end if;
    if exists (select 1 from public.member_stripe_payment_methods where user_id=src and active)
      or exists (select 1 from public.membership_payment_preferences where user_id=src and (auto_renew or stripe_payment_method_id is not null))
      or exists (select 1 from public.renewal_guardians where guardian_id=src)
    then problems := array_append(problems,'Keep the login with the saved payment method or guardian authority, or resolve that authority first.'); end if;
    if exists (select 1 from public.renewal_orders where member_id in (src,dest) and state not in ('paid','failed'))
      or exists (select 1 from public.xero_invoice_portal_payments where user_id in (src,dest) and status in ('pending','needs_review'))
      or exists (select 1 from public.membership_provider_payments where user_id in (src,dest) and status in ('pending','processing','needs_review'))
      or exists (select 1 from public.account_transactions where user_id in (src,dest) and stripe_checkout_session_id is not null and verified_status='pending')
      or exists (select 1 from public.users where id in (src,dest) and xero_contact_sync_status in ('queued','syncing'))
      or exists (select 1 from public.flight_charge_shares where payer_id in (src,dest) and operation_token is not null)
      or exists (select 1 from public.xero_sync_queue where entity_id in (src,dest) and status in ('processing','pending'))
    then problems := array_append(problems,'Finish outstanding payment or Xero sync operations first.'); end if;

    perform 1 from public.students where id in (dest,src) order by id for update;
    select * into sa from public.students where id=dest;
    select * into sb from public.students where id=src;
    if (nullif(trim(sa.casa_id),'') <> nullif(trim(sb.casa_id),'') or nullif(trim(sa.raaus_id),'') <> nullif(trim(sb.raaus_id),''))
    then problems := array_append(problems,'The CASA or RAAus numbers disagree. Verify that these are the same pilot first.'); end if;
    total := coalesce(sa.prepaid_balance,0) + coalesce(sb.prepaid_balance,0);
    originals := jsonb_build_array(a,b,sa,sb);
    a := private.merge_profile_details(a,sa);
    b := private.merge_profile_details(b,sb);
    fields := fields || array['mobile_phone','home_phone','work_phone','alternate_phone','address',
                               'occupation','date_of_birth','emergency_contact'];
  end if;
  if a is null or b is null then raise exception 'One profile has changed or already been merged. Search again.'; end if;
  if jsonb_typeof(choices)<>'object' or choices-fields <> '{}'::jsonb then raise exception 'Invalid profile field.'; end if;

  foreach field in array fields loop
    if choices ? field and coalesce(choices->>field,'') not in ('keep','other') then raise exception 'Invalid field choice.'; end if;
    from_other := coalesce(choices->>field,case when nullif(trim(a->>field),'') is null then 'other' else 'keep' end)='other';
    options := options || jsonb_build_object(field, jsonb_build_object('keep',a->>field,'other',b->>field,
      'selected',case when from_other then 'other' else 'keep' end));
    picked := picked || jsonb_build_object(field,case when from_other then b->>field else a->>field end);
    if nullif(trim(picked->>field),'') is null and (nullif(trim(a->>field),'') is not null or nullif(trim(b->>field),'') is not null)
    then problems := array_append(problems,'Keep the available value instead of a blank field.'); end if;
  end loop;

  emergency := case when options#>>'{emergency_contact,selected}'='other' then b else a end;
  contact := coalesce(a->>'xero_contact_id', b->>'xero_contact_id');
  select tenant_id into tenant from public.xero_connection_settings where id and disconnected_at is null and tenant_id=expected_tenant_id;
  if a->>'xero_contact_id' <> b->>'xero_contact_id' then
    problems := array_append(problems,'Different Xero contacts. Reconcile the two contacts and relink the correct account before merging.');
  elsif contact is not null then
    if tenant is null or tenant <> a->>'xero_tenant_id' or tenant <> b->>'xero_tenant_id'
      or (kind='user' and (coalesce(a->>'xero_tenant_id',b->>'xero_tenant_id') is null
        or (case when a->>'xero_contact_id' is null then b else a end ->>'xero_origin_verified')::boolean is not true))
    then problems := array_append(problems,'Verify the Xero contact in the connected organisation before merging.'); end if;
    select jsonb_build_object('checkedAt',checked_at,'creditCents',overpayment_cents+prepayment_cents+credit_note_cents,
      'dueCents',outstanding_cents) into snapshot from public.xero_balance_snapshots where tenant_id=tenant and contact_id=contact;
  end if;

  for l in select * from private.contact_merge_links(kind) loop
    execute format(
      'select coalesce(jsonb_agg(row_key order by row_key) filter(where owner_id=$1), ''[]''),
              md5(string_agg(row_key || owner_id::text || version, '','' order by row_key,owner_id)),
              md5(string_agg(content, '','' order by content) filter(where owner_id=$1))
       from (select %I as owner_id, %I::text as row_key, xmin::text as version,
             md5((to_jsonb(r) - %L::text[] - ''updated_at'')::text) as content from public.%I r
             where %I in ($1,$2) order by 2 for update) locked',
      l.col,case when l.rel in ('logbook_baselines','wix_member_contacts') then 'user_id'
                 when l.rel='goboko_booking_imports' then 'goboko_booking_id'
                 when l.rel='membership_application_billing' then 'application_id' else 'id' end,
      case when l.rel='trial_flight_vouchers' then array['payer_user_id','redeemed_by_user_id'] else array[l.col] end,l.rel,l.col
    ) into ids,revision,ownership_hash using src,dest;
    versions := versions || jsonb_build_object(l.rel||'.'||l.col,revision);
    if jsonb_array_length(ids)>0 then
      counts := counts || jsonb_build_object(l.category,coalesce((counts->>l.category)::int,0)+jsonb_array_length(ids));
      original_hashes := original_hashes || jsonb_build_object(l.rel||'.'||l.col,ownership_hash);
      moved := moved || jsonb_build_object(l.rel||'.'||l.col,ids);
    end if;
  end loop;
  if kind='user' then
    -- One-per-member and composite unique records must never be overwritten.
    for l in select * from (values
      ('club_memberships','user_id','true','club memberships'),
      ('logbook_baselines','user_id','true','opening logbook totals'),
      ('wix_member_contacts','user_id','true','Wix accounts'),
      ('membership_applications','user_id','a.status=''pending'' and b.status=''pending''','pending membership applications'),
      ('member_medicals','user_id','a.status=''legacy'' and b.status=''legacy''','legacy medicals'),
      ('licences','student_id','a.is_active and b.is_active and lower(trim(a.type))=lower(trim(b.type))','active licences of the same type'),
      ('flight_charge_shares','payer_id','a.flight_log_id=b.flight_log_id','both shares of one flight'),
      ('logbook_entry_notes','user_id','a.flight_log_id=b.flight_log_id','notes on the same flight'),
      ('student_syllabi','student_id','a.syllabus_id=b.syllabus_id','matching syllabi'),
      ('student_course_enrolments','student_id','a.course_id=b.course_id','matching course enrolments'),
      ('learning_program_enrolments','user_id','a.program_id=b.program_id','matching learning enrolments'),
      ('learning_step_progress','user_id','a.step_id=b.step_id','matching learning progress')
    ) conflicts(rel,col,predicate,label) loop
      if not (moved ? (l.rel||'.'||l.col)) then continue; end if;
      execute format('select exists (select from public.%1$I a join public.%1$I b on %3$s where a.%2$I=$1 and b.%2$I=$2)',
        l.rel,l.col,l.predicate) into from_other using src,dest;
      if from_other then problems := array_append(problems,'Review duplicate '||l.label||' before merging.'); end if;
    end loop;
  else
    select counts || jsonb_build_object('Flights',count(*)) into counts
      from public.flight_logs f join public.bookings k on k.id=f.booking_id where k.casual_contact_id=src;
    select counts || jsonb_build_object('Ground sessions',count(*)) into counts
      from public.ground_session_logs g join public.bookings k on k.id=g.booking_id where k.casual_contact_id=src;
  end if;

  -- Invoice numbers and payment allocations remain on the original log.
  -- Also check visitor invoices, which use a shared placeholder student.
  perform 1 from public.manual_flight_invoice_reviews r join public.flight_logs f on f.id=r.flight_log_id
    left join public.bookings k on k.id=f.booking_id
    where (kind='visitor' and k.casual_contact_id in (src,dest)) or (kind='user' and f.student_id in (src,dest))
    order by r.flight_log_id for update of r;
  if exists (select 1 from public.manual_flight_invoice_reviews r join public.flight_logs f on f.id=r.flight_log_id
    left join public.bookings k on k.id=f.booking_id
    where ((kind='visitor' and k.casual_contact_id in (src,dest)) or (kind='user' and f.student_id in (src,dest)))
    and r.operation_token is not null)
  then problems := array_append(problems,'Wait for invoice processing to finish, then preview again.'); end if;
  select count(distinct invoice_id) into invoice_count from (
    select f.xero_invoice_id as invoice_id from public.flight_logs f left join public.bookings k on k.id=f.booking_id
      where (kind='visitor' and k.casual_contact_id=src) or (kind='user' and f.student_id=src)
    union all
    select g.xero_invoice_id from public.ground_session_logs g left join public.bookings k on k.id=g.booking_id
      where (kind='visitor' and k.casual_contact_id=src) or (kind='user' and g.student_id=src)
    union all select xero_invoice_id from public.flight_charge_shares where kind='user' and payer_id=src
  ) linked;
  if invoice_count>0 then counts := counts || jsonb_build_object('Xero invoice links',invoice_count); end if;
  result := jsonb_build_object('kind',kind,'keepId',dest,'otherId',src,'login',case when kind='user' then a->>'email' end,
    'options',options,'details',picked,'counts',counts,'blockers',problems,
    'portalBalances',case when kind='user' then jsonb_build_array(coalesce(sa.prepaid_balance,0),coalesce(sb.prepaid_balance,0),total) end,
    'xero',jsonb_build_object('keep',a->>'xero_contact_name','other',b->>'xero_contact_name',
       'keepId',a->>'xero_contact_id','otherId',b->>'xero_contact_id','snapshot',snapshot));
  digest_value := sha256(convert_to(jsonb_build_array(actor,originals,choices,versions,result,tenant)::text,'UTF8'));
  if mode='preview' then
    delete from private.contact_merge_previews where expires_at<now();
    if cardinality(problems)=0 then
      insert into private.contact_merge_previews(actor_id,fingerprint) values(actor,digest_value)
        returning id into preview_id;
    end if;
    return result || jsonb_build_object('previewId',preview_id);
  end if;
  if cardinality(problems)>0 then raise exception '%',problems[1]; end if;
  preview_id := (p_request->>'previewId')::uuid;
  if p_request->'confirmed' is distinct from 'true'::jsonb then raise exception 'Confirm the two records are the same person.'; end if;
  delete from private.contact_merge_previews p where p.id=preview_id and p.actor_id=actor
    and p.fingerprint=digest_value and p.expires_at>clock_timestamp();
  if not found then raise exception 'The preview has changed or expired. Review the latest details before merging.'; end if;

  insert into private.contact_merges(id,kind,kept_id,removed_id,actor_id,before_profiles,moved_records,preview)
    values(preview_id,kind,dest,src,actor,originals,moved,result);
  for l in select * from private.contact_merge_links(kind) loop
    ids := moved->(l.rel||'.'||l.col);
    if ids is null then continue; end if;
    perform set_config('bfc.merge_relation',l.rel,true);
    -- Any side effect on non-ownership data, even from a future trigger,
    -- aborts the entire merge. Ignore only automatic update timestamps.
    execute format('with changed as (
       update public.%I r set %I=$1 where %I=$2
       returning %I as owner_id,md5((to_jsonb(r) - %L::text[] - ''updated_at'')::text) as content
     ) select count(*) filter (where owner_id=$1),md5(string_agg(content,'','' order by content)) from changed',
     l.rel,l.col,l.col,l.col,case when l.rel='trial_flight_vouchers' then array['payer_user_id','redeemed_by_user_id'] else array[l.col] end) into affected,ownership_hash using dest,src;
    if affected<>jsonb_array_length(ids) or ownership_hash is distinct from original_hashes->>(l.rel||'.'||l.col)
    then raise exception 'Linked records changed during the merge. Review again.'; end if;
    perform set_config('bfc.merge_relation','',true);
  end loop;

  if kind='visitor' then
    -- Older signup matching uses email without testing status. Remove that
    -- match on the tombstone while preserving the original in the audit log.
    update public.casual_contacts set status='merged',email=null,phone=null,xero_contact_id=null,
      xero_contact_name=null,xero_contact_email=null,xero_contact_linked_at=null,updated_at=now(),
      metadata=coalesce(metadata,'{}')||jsonb_build_object('mergedInto',dest) where id=src;
    update public.casual_contacts set name=picked->>'name',email=picked->>'email',phone=picked->>'phone',
      xero_contact_id=contact,
      xero_contact_name=case when xero_contact_id is null then b->>'xero_contact_name' else xero_contact_name end,
      xero_contact_email=case when xero_contact_id is null then b->>'xero_contact_email' else xero_contact_email end,
      xero_contact_linked_at=coalesce(xero_contact_linked_at,(b->>'xero_contact_linked_at')::timestamptz),
      last_booking_at=greatest(last_booking_at,(b->>'last_booking_at')::timestamptz),updated_at=now() where id=dest;
    insert into public.casual_contact_events(casual_contact_id,event_type,actor_id,details)
      values(dest,'merged',actor,jsonb_build_object('from',src,'mergeId',preview_id,'counts',counts));
  else
    if sb.id is not null then
      insert into public.students(id) values(dest) on conflict(id) do nothing;
      update public.students set prepaid_balance=0 where id=src;
      if sa.medical_type is null and sb.medical_type is not null and not exists (
          select 1 from public.member_medicals where user_id=dest
      ) then
        update public.students set medical_type=sb.medical_type,medical_expiry=sb.medical_expiry where id=dest;
      end if;
      update public.students set prepaid_balance=total,raaus_id=coalesce(nullif(raaus_id,''),sb.raaus_id),
        casa_id=coalesce(nullif(casa_id,''),sb.casa_id),occupation=picked->>'occupation',
        alternate_phone=picked->>'alternate_phone',
        last_flight_review=greatest(last_flight_review,sb.last_flight_review),
        last_casa_afr_date=greatest(last_casa_afr_date,sb.last_casa_afr_date),
        last_raaus_bfr_date=greatest(last_raaus_bfr_date,sb.last_raaus_bfr_date),
        licence_expiry=coalesce(licence_expiry,sb.licence_expiry),updated_at=now() where id=dest;
      if (select prepaid_balance from public.students where id=dest) is distinct from total
        or (select prepaid_balance from public.students where id=src) is distinct from 0
      then raise exception 'Could not preserve the complete portal balance.'; end if;
    end if;
    select * into person from public.users where id=src;
    perform set_config('bfc.merge_relation','users',true);
    update public.users set is_active=false,is_merged=true,xero_contact_id=null,xero_contact_name=null,xero_contact_email=null,
      xero_contact_linked_at=null,xero_contact_sync_status='not_linked',updated_at=now() where id=src;
    update public.users set name=picked->>'name',phone=picked->>'phone',mobile_phone=picked->>'mobile_phone',
      home_phone=picked->>'home_phone',work_phone=picked->>'work_phone',address=picked->>'address',
      date_of_birth=(picked->>'date_of_birth')::date,emergency_contact_name=emergency->>'emergency_contact_name',
      emergency_contact_phone=emergency->>'emergency_contact_phone',emergency_contact_relationship=emergency->>'emergency_contact_relationship',
      updated_at=now() where id=dest;
    if person.xero_contact_id is not null then
      update public.users set xero_contact_id=person.xero_contact_id,xero_contact_name=person.xero_contact_name,
        xero_contact_email=person.xero_contact_email,xero_contact_linked_at=person.xero_contact_linked_at,
        xero_contact_sync_status=person.xero_contact_sync_status,xero_contact_last_synced_at=person.xero_contact_last_synced_at,
        xero_contact_sync_error=person.xero_contact_sync_error,xero_tenant_id=person.xero_tenant_id,
        xero_origin_verified=person.xero_origin_verified where id=dest;
      insert into public.xero_contact_link_history(user_id,tenant_id,contact_id,contact_name,contact_email,actor_id)
        values(dest,tenant,contact,person.xero_contact_name,person.xero_contact_email,actor);
    end if;
    perform set_config('bfc.merge_relation','',true);
    if not exists (select 1 from public.users where id=dest and xero_contact_id is not distinct from contact
      and email=a->>'email' and is_active and not is_merged)
      or not exists (select 1 from public.users where id=src and is_merged and not is_active and xero_contact_id is null)
    then raise exception 'The login or Xero link could not be preserved. Nothing was merged.'; end if;
  end if;
  return jsonb_build_object('mergeId',preview_id,'keptId',dest,'name',picked->>'name','counts',counts);
exception
  when unique_violation or foreign_key_violation or check_violation then
    raise exception 'Conflicting linked records. Nothing was merged. Review the two profiles first.';
  when lock_not_available or deadlock_detected then
    raise exception 'These profiles are being updated. Wait a moment and preview again.';
end $$;
revoke all on function public.admin_contact_merge(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.admin_contact_merge(jsonb) to authenticated;
insert into private.function_permission_manifest
(signature,function_name,classification,allowed_roles,security_definer,fixed_search_path,rationale,reviewed_at)
values ('public.admin_contact_merge(p_request jsonb)','admin_contact_merge','staff_aal2',array['authenticated'],true,true,
  'Active MFA administrators only. Revalidate a single-use preview and move history atomically.',current_date);
select private.assert_function_permission_manifest();
