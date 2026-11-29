-- Transfer both scholarship components atomically without bypassing booking protections.
create or replace function private.protect_scholarship_booking_pair()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare v_id uuid; v_promotion jsonb;
begin
  select id into v_id from public.scholarship_registrations where status='confirmed' and old.id in (ground_booking_id,flight_booking_id);
  if v_id is null or current_setting('bfc.scholarship_registration',true)=v_id::text then
    if tg_op='DELETE' then return old; else return new; end if;
  end if;
  if tg_op='DELETE' then raise exception 'Cancel this paired interview from the Scholarship admin page.'; end if;
  -- Only the service-only promotion RPC supplies this transaction-local scope.
  -- It cannot authorise schedule, resource, status, or guest snapshot changes.
  v_promotion := nullif(current_setting('bfc.casual_promotion',true),'')::jsonb;
  if coalesce(auth.role(),'') = 'service_role'
     and v_promotion->'booking_ids' ? old.id::text
     and v_promotion->>'target_user_id' = new.student_id::text
     and old.is_guest_booking and new.is_guest_booking is false
     and (to_jsonb(new) - 'student_id' - 'is_guest_booking')
       = (to_jsonb(old) - 'student_id' - 'is_guest_booking') then
    return new;
  end if;
  if (new.start_time,new.end_time,new.instructor_id,new.aircraft_id,new.student_id,new.deleted_at,new.is_guest_booking,new.guest_email,new.guest_name,new.guest_phone) is distinct from (old.start_time,old.end_time,old.instructor_id,old.aircraft_id,old.student_id,old.deleted_at,old.is_guest_booking,old.guest_email,old.guest_name,old.guest_phone)
     or new.status in ('cancelled','no-show') then raise exception 'Manage this paired interview from the Scholarship admin page.'; end if;
  return new;
end $$;

create or replace function public.promote_casual_contact_history(
  p_booking_id uuid,
  p_target_user_id uuid,
  p_link_all boolean default true,
  p_actor_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_booking public.bookings%rowtype;
  v_contact public.casual_contacts%rowtype;
  v_booking_ids uuid[];
  v_flight_ids uuid[];
  v_record_ids uuid[];
  v_review_ids uuid[];
  v_previous_promotion text;
  v_booking_count integer := 0;
  v_flight_count integer := 0;
  v_record_count integer := 0;
  v_review_count integer := 0;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'This operation is restricted to the portal service';
  end if;

  select * into v_booking from public.bookings where id = p_booking_id for update;
  if not found then raise exception 'Booking not found'; end if;
  if not coalesce(v_booking.is_guest_booking, false) then raise exception 'This booking is already linked to a profile'; end if;
  if v_booking.casual_contact_id is null then raise exception 'This booking does not have a casual contact'; end if;
  if not exists (select 1 from public.users where id = p_target_user_id) then raise exception 'Target profile not found'; end if;

  select * into v_contact from public.casual_contacts where id = v_booking.casual_contact_id for update;

  select coalesce(array_agg(id), array[]::uuid[]) into v_booking_ids
  from public.bookings
  where is_guest_booking
    and (id = p_booking_id or (p_link_all and casual_contact_id = v_booking.casual_contact_id));

  -- A scholarship interview is one visit, even when link-all is disabled.
  -- Lock registrations so cancellation/rescheduling cannot change the pair mid-transfer.
  perform 1 from public.scholarship_registrations r
  where r.ground_booking_id = any(v_booking_ids) or r.flight_booking_id = any(v_booking_ids)
  order by r.id for update;

  if exists (
    select 1 from public.scholarship_registrations r
    join public.bookings b on b.id in (r.ground_booking_id, r.flight_booking_id)
    where (r.ground_booking_id = any(v_booking_ids) or r.flight_booking_id = any(v_booking_ids))
      and (b.casual_contact_id is distinct from v_booking.casual_contact_id
        or (not coalesce(b.is_guest_booking,false) and b.student_id is distinct from p_target_user_id))
  ) then raise exception 'The interview bookings have different profile links. Please contact an administrator.'; end if;

  select coalesce(array_agg(distinct b.id), array[]::uuid[]) into v_booking_ids
  from public.bookings b
  where b.is_guest_booking and (b.id = any(v_booking_ids) or exists (
    select 1 from public.scholarship_registrations r
    where (r.ground_booking_id = any(v_booking_ids) or r.flight_booking_id = any(v_booking_ids))
      and b.id in (r.ground_booking_id,r.flight_booking_id)
  ));

  select coalesce(array_agg(id), array[]::uuid[]) into v_flight_ids
  from public.flight_logs where booking_id = any(v_booking_ids);
  select coalesce(array_agg(id), array[]::uuid[]) into v_record_ids
  from public.training_records where booking_id = any(v_booking_ids);
  select coalesce(array_agg(id), array[]::uuid[]) into v_review_ids
  from public.flight_review_records
  where booking_id = any(v_booking_ids)
     or flight_log_id = any(v_flight_ids)
     or source_training_record_id = any(v_record_ids);

  update public.trial_flight_vouchers
  set redeemed_by_user_id = p_target_user_id,
      redeemed_at = coalesce(redeemed_at, now()),
      status = case when status = 'issued' then 'redeemed' else status end,
      updated_at = now()
  where booked_booking_id = any(v_booking_ids);

  v_previous_promotion := current_setting('bfc.casual_promotion',true);
  perform set_config('bfc.casual_promotion',jsonb_build_object(
    'booking_ids',v_booking_ids,'target_user_id',p_target_user_id
  )::text,true);
  update public.bookings
  set student_id = p_target_user_id,
      is_guest_booking = false
  where id = any(v_booking_ids);
  get diagnostics v_booking_count = row_count;
  perform set_config('bfc.casual_promotion',coalesce(v_previous_promotion,''),true);

  update public.flight_logs set student_id = p_target_user_id where id = any(v_flight_ids);
  get diagnostics v_flight_count = row_count;
  update public.training_records set student_id = p_target_user_id where id = any(v_record_ids);
  get diagnostics v_record_count = row_count;
  update public.student_matrix_assessments set student_id = p_target_user_id where training_record_id = any(v_record_ids);
  update public.training_deficiencies set student_id = p_target_user_id
    where source_training_record_id = any(v_record_ids) or resolution_training_record_id = any(v_record_ids);

  update public.flight_review_records set candidate_id = p_target_user_id where id = any(v_review_ids);
  get diagnostics v_review_count = row_count;
  update public.flight_review_attachments set candidate_id = p_target_user_id where review_record_id = any(v_review_ids);
  update public.account_transactions set user_id = p_target_user_id
    where user_id = v_booking.student_id
      and type = 'flight_charge'
      and flight_log_id = any(v_flight_ids);
  update public.notifications set user_id = p_target_user_id
    where user_id = v_booking.student_id
      and booking_id = any(v_booking_ids);

  if p_link_all then
    update public.users target
    set xero_contact_id = case
          when target.xero_contact_id is null
            and v_contact.xero_contact_id is not null
            and not exists (select 1 from public.users other where other.id <> target.id and other.xero_contact_id = v_contact.xero_contact_id)
          then v_contact.xero_contact_id else target.xero_contact_id end,
        xero_contact_name = coalesce(target.xero_contact_name, v_contact.xero_contact_name),
        xero_contact_email = coalesce(target.xero_contact_email, v_contact.xero_contact_email),
        xero_contact_linked_at = case when target.xero_contact_id is null and v_contact.xero_contact_id is not null then coalesce(v_contact.xero_contact_linked_at, now()) else target.xero_contact_linked_at end
    where target.id = p_target_user_id;

    update public.casual_contacts
    set status = 'promoted',
        promoted_to_user_id = p_target_user_id,
        promoted_at = now(),
        updated_at = now()
    where id = v_contact.id;
  else
    update public.casual_contacts
    set updated_at = now()
    where id = v_contact.id;
  end if;

  insert into public.casual_contact_events(casual_contact_id, event_type, booking_id, target_user_id, actor_id, details)
  values (
    v_contact.id,
    case when p_link_all then 'promoted' else 'booking_linked' end,
    p_booking_id,
    p_target_user_id,
    p_actor_id,
    jsonb_build_object(
      'linkAll', p_link_all,
      'bookingCount', v_booking_count,
      'flightLogCount', v_flight_count,
      'trainingRecordCount', v_record_count,
      'reviewCount', v_review_count
    )
  );

  return jsonb_build_object(
    'bookingCount', v_booking_count,
    'flightLogCount', v_flight_count,
    'trainingRecordCount', v_record_count,
    'reviewCount', v_review_count
  );
end;
$$;

revoke all on function public.promote_casual_contact_history(uuid, uuid, boolean, uuid)
  from public, anon, authenticated;
grant execute on function public.promote_casual_contact_history(uuid, uuid, boolean, uuid)
  to service_role;

select private.assert_function_permission_manifest();
