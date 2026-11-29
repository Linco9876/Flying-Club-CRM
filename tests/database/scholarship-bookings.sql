\set ON_ERROR_STOP on
begin;
create schema private;
create schema vault;
create schema net;
create schema cron;
create function private.assert_function_permission_manifest() returns void language sql as $$select$$;
create table private.function_permission_manifest(signature text,function_name text,classification text,allowed_roles text[],security_definer boolean,fixed_search_path boolean,rationale text,reviewed_at date);
create table vault.decrypted_secrets(name text,decrypted_secret text);
create function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds integer) returns bigint language sql as $$select 1::bigint$$;
create function cron.schedule(text,text,text) returns bigint language sql as $$select 1::bigint$$;
create table public.users(id uuid primary key, name text,email text,role text,is_active boolean default true,portal_access_scope text default 'full',created_at timestamptz default now());
create table public.user_roles(user_id uuid,role text);
create table public.aircraft(id uuid primary key,registration text,status text default 'serviceable',maintenance_grounded boolean default false,is_archived boolean default false);
create table public.duty_clock_locations(id uuid primary key,is_active boolean,name text);
create table public.calendar_settings(conflict_rules text,updated_at timestamptz);
insert into public.calendar_settings values('waitlist',now());
create table public.bookings(id uuid primary key default gen_random_uuid(),student_id uuid,instructor_id uuid,aircraft_id uuid,start_time timestamptz,end_time timestamptz,payment_type text,notes text,booking_kind text,status text default 'confirmed',is_guest_booking boolean,guest_name text,guest_email text,guest_phone text,deleted_at timestamptz,has_conflict boolean default false,waitlist_reason text,waitlisted_by_defect_id uuid,waitlisted_by_milestone_id uuid,flight_logged boolean default false,ground_session_logged boolean default false,cancelled_at timestamptz,cancellation_notes text,updated_at timestamptz default now());
create table public.guest_booking_email_deliveries(booking_id uuid,status text,suppression_reason text);
create function public.instructor_available_at_location_for_slot(uuid,timestamptz,timestamptz,uuid) returns boolean language sql as $$select coalesce(current_setting('test.unavailable',true),'')<>'yes'$$;
create function private.booking_licence_medical_results(public.bookings,timestamptz,timestamptz) returns jsonb language sql as $$select '{"instructor":{"eligible":true}}'::jsonb$$;
CREATE OR REPLACE FUNCTION public.apply_booking_conflict_policy()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_policy text := 'waitlist';
  v_has_conflict boolean := false;
  v_lock_key text;
begin
  -- Lock every old/new resource in a stable order. This closes the race where
  -- two browsers can both observe an empty slot and confirm simultaneously.
  if tg_op = 'UPDATE' then
    for v_lock_key in
      select distinct resource_key
      from (
        values
          (case when new.aircraft_id is not null and new.aircraft_id <> '00000000-0000-4000-8000-000000000001'::uuid then 'aircraft:' || new.aircraft_id::text end),
          (case when new.instructor_id is not null then 'instructor:' || new.instructor_id::text end),
          (case when old.aircraft_id is not null and old.aircraft_id <> '00000000-0000-4000-8000-000000000001'::uuid then 'aircraft:' || old.aircraft_id::text end),
          (case when old.instructor_id is not null then 'instructor:' || old.instructor_id::text end)
      ) resources(resource_key)
      where resource_key is not null
      order by resource_key
    loop
      perform pg_advisory_xact_lock(hashtextextended(v_lock_key, 0));
    end loop;
  else
    for v_lock_key in
      select distinct resource_key
      from (
        values
          (case when new.aircraft_id is not null and new.aircraft_id <> '00000000-0000-4000-8000-000000000001'::uuid then 'aircraft:' || new.aircraft_id::text end),
          (case when new.instructor_id is not null then 'instructor:' || new.instructor_id::text end)
      ) resources(resource_key)
      where resource_key is not null
      order by resource_key
    loop
      perform pg_advisory_xact_lock(hashtextextended(v_lock_key, 0));
    end loop;
  end if;

  if new.deleted_at is not null
     or new.status in ('cancelled', 'completed', 'no-show') then
    return new;
  end if;

  select coalesce(conflict_rules, 'waitlist')
    into v_policy
  from public.calendar_settings
  order by updated_at desc nulls last
  limit 1;

  select exists (
    select 1
    from public.bookings existing
    where existing.id is distinct from new.id
      and existing.deleted_at is null
      and existing.status in ('confirmed', 'pending_approval', 'pending_supervision')
      and coalesce(existing.has_conflict, false) is false
      and existing.start_time < new.end_time
      and existing.end_time > new.start_time
      and (
        (new.aircraft_id is not null and new.aircraft_id <> '00000000-0000-4000-8000-000000000001'::uuid and existing.aircraft_id = new.aircraft_id)
        or (new.instructor_id is not null and existing.instructor_id = new.instructor_id)
      )
  ) into v_has_conflict;

  if v_has_conflict then
    if v_policy in ('block', 'hard-block') then
      raise exception 'This booking conflicts with an existing confirmed booking'
        using errcode = 'P0001';
    end if;

    new.has_conflict := true;
    new.waitlist_reason := 'resource_conflict';
    if v_policy in ('approval', 'staff-approval') then
      new.status := 'pending_approval';
    end if;
  elsif new.waitlist_reason = 'resource_conflict'
     or (
       coalesce(new.has_conflict, false)
       and new.waitlist_reason is null
       and new.waitlisted_by_defect_id is null
       and new.waitlisted_by_milestone_id is null
     ) then
    new.has_conflict := false;
    new.waitlist_reason := null;
  end if;

  return new;
end;
$function$;

create trigger apply_booking_conflict_policy_trigger before insert or update on public.bookings for each row execute function public.apply_booking_conflict_policy();
create function public.test_reject_flight() returns trigger language plpgsql as $$begin if new.booking_kind='flight' and current_setting('test.reject_flight',true)='yes' then raise exception 'Flight deliberately rejected'; end if; return new; end$$;
create trigger test_reject_flight before insert on public.bookings for each row execute function public.test_reject_flight();
\ir ../../supabase/migrations/20260917090000_scholarship_interview_bookings.sql
\ir ../../supabase/migrations/20260917091000_scholarship_email_retry_recovery.sql
insert into public.users(id,name,email,role,portal_access_scope) values
 ('11111111-1111-4111-8111-111111111111','Ground Instructor','ground@example.test','instructor','full'),
 ('22222222-2222-4222-8222-222222222222','Flight Instructor','flight@example.test','instructor','full'),
 ('33333333-3333-4333-8333-333333333333','Guest','guest@example.test','student','guest_placeholder'),
 ('44444444-4444-4444-8444-444444444444','Existing Member','member@example.test','student','full');
insert into public.aircraft(id,registration) values('55555555-5555-4555-8555-555555555555','24-TEST');
insert into public.duty_clock_locations values(gen_random_uuid(),true,'Bendigo');
update public.scholarship_settings set enabled=true;
insert into public.scholarship_slots(id,start_time,ground_instructor_id,flight_instructor_id,aircraft_id) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',now()+interval '10 days','11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','55555555-5555-4555-8555-555555555555'),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',now()+interval '11 days','11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','55555555-5555-4555-8555-555555555555'),
 ('cccccccc-cccc-4ccc-8ccc-cccccccccccc',now()+interval '10 days','11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','55555555-5555-4555-8555-555555555555');
do $$
declare payload jsonb:='{"slot_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","name":"Applicant One","email":" Applicant@Example.test ","phone":"0400123456","request_id":"77777777-7777-4777-8777-777777777777"}';
  r public.scholarship_registrations; g public.bookings; f public.bookings; failed boolean; count_before integer; response jsonb;
begin
  if has_function_privilege('anon','public.scholarship_action(text,jsonb)','execute') or has_function_privilege('authenticated','public.scholarship_action(text,jsonb)','execute') then raise exception 'Public role can bypass edge admin authentication'; end if;
  if has_table_privilege('anon','public.scholarship_registrations','select') then raise exception 'Applicant data exposed'; end if;
  perform set_config('test.reject_flight','yes',true);
  failed:=false; begin perform public.scholarship_action('book',payload); exception when others then failed:=true; end;
  if not failed or exists(select 1 from public.bookings) or exists(select 1 from public.scholarship_registrations) then raise exception 'Failed flight left a partial booking'; end if;
  perform set_config('test.reject_flight','no',true);
  perform public.scholarship_action('book',payload);
  select * into r from public.scholarship_registrations where email='applicant@example.test';
  select * into g from public.bookings where id=r.ground_booking_id;
  select * into f from public.bookings where id=r.flight_booking_id;
  if g.end_time-g.start_time<>interval '45 minutes' or f.end_time-f.start_time<>interval '1 hour' or g.end_time<>f.start_time or g.aircraft_id is not null or f.aircraft_id is null or g.instructor_id=f.instructor_id or not g.is_guest_booking then raise exception 'Incorrect paired itinerary'; end if;
  perform public.scholarship_action('book',payload);
  if (select count(*) from public.bookings)<>2 or (select count(*) from public.scholarship_email_deliveries)<>1 then raise exception 'Retry duplicated bookings/email'; end if;
  failed:=false; begin perform public.scholarship_action('book',payload||'{"slot_id":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","email":"APPLICANT@example.test"}'::jsonb); exception when others then failed:=true; end;
  if not failed then raise exception 'Duplicate email accepted'; end if;
  failed:=false; begin perform public.scholarship_action('book',payload||'{"email":"other@example.test"}'::jsonb); exception when others then failed:=true; end;
  if not failed then raise exception 'Slot double booked'; end if;
  failed:=false; begin perform public.scholarship_action('book',payload||'{"slot_id":"cccccccc-cccc-4ccc-8ccc-cccccccccccc","email":"other@example.test"}'::jsonb); exception when others then failed:=true; end;
  if not failed then raise exception 'Resource double booked via another slot'; end if;
  response:=public.scholarship_action('public');
  if jsonb_array_length(response->'slots')<>1 or response::text like '%applicant@example.test%' then raise exception 'Public availability exposes occupied slots or applicant details'; end if;
  failed:=false; begin update public.bookings set start_time=start_time+interval '10 minutes' where id=g.id; exception when others then failed:=true; end;
  if not failed then raise exception 'Calendar edit broke pair'; end if;
  perform public.scholarship_action('reschedule',jsonb_build_object('id',r.id,'slot_id','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'));
  select * into g from public.bookings where id=r.ground_booking_id; select * into f from public.bookings where id=r.flight_booking_id;
  if g.end_time<>f.start_time or g.status<>'confirmed' or f.status<>'confirmed' then raise exception 'Reschedule failed'; end if;
  perform public.scholarship_action('cancel',jsonb_build_object('id',r.id));
  if (select count(*) from public.bookings where status='cancelled')<>2 then raise exception 'Cancellation did not release both sessions'; end if;
  perform public.scholarship_action('book',payload||'{"email":"MEMBER@example.test"}'::jsonb);
  if (select count(*) from public.bookings where student_id='44444444-4444-4444-8444-444444444444' and not is_guest_booking)<>2 then raise exception 'Existing member not matched'; end if;
  perform set_config('test.unavailable','yes',true);
  failed:=false; begin perform public.scholarship_action('book',payload||'{"slot_id":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","email":"new@example.test"}'::jsonb); exception when others then failed:=true; end;
  if not failed then raise exception 'Unavailable instructor accepted'; end if;
  for count_before in 1..12 loop if not public.scholarship_rate_limit('test-ip') then raise exception 'Throttle rejected early'; end if; end loop;
  if public.scholarship_rate_limit('test-ip') then raise exception 'Throttle did not limit abuse'; end if;
end$$;
-- Run after the legacy booking scenarios above, in the same disposable transaction.
select set_config('test.unavailable','no',true);
delete from public.scholarship_slots where id='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
\ir ../../supabase/migrations/20261106100000_scholarship_rounds.sql
do $test$
declare src jsonb; draft jsonb; r public.scholarship_registrations;
  g public.bookings; f public.bookings; target timestamptz:=now()+interval '50 days';
  slot uuid; second_slot uuid; initial_slot uuid; n integer; blocked boolean;
  resources jsonb; body jsonb; itinerary jsonb;
begin
  src:=public.scholarship_action('admin','{"year":2026}');
  perform public.scholarship_action('create-round','{"year":2027,"copy_year":2026}');
  draft:=public.scholarship_action('admin','{"year":2027}');
  if draft->'settings'->>'state'<>'draft' or draft->'slots'<>'[]'::jsonb or draft->'registrations'<>'[]'::jsonb or draft->'emails'<>'[]'::jsonb or draft->'settings'->>'contact_email'<>src->'settings'->>'contact_email' then raise exception 'Settings-only copy failed'; end if;
  if (public.scholarship_action('public')->>'year')::integer<>2026 then raise exception 'Draft replaced the public round'; end if;
  resources:=jsonb_build_object('year',2027,'ground_instructor_id',src->'settings'->>'default_ground','flight_instructor_id',src->'settings'->>'default_flight','aircraft_id',src->'settings'->>'default_aircraft');
  perform public.scholarship_action('add-day',resources||jsonb_build_object('starts',jsonb_build_array(target,target+interval '2 hours')));
  blocked:=false; begin
    perform public.scholarship_action('add-day',resources||jsonb_build_object('starts',jsonb_build_array(target+interval '1 day',target)));
  exception when raise_exception then blocked:=true; end;
  if not blocked or (select count(*) from public.scholarship_slots where round_year=2027)<>2 then raise exception 'Partial day accepted'; end if;
  select id into slot from public.scholarship_slots where start_time=target; initial_slot:=slot;
  select id into second_slot from public.scholarship_slots where start_time=target+interval '2 hours';
  body:=jsonb_build_object('year',2027,'slot_id',slot,'email','member@example.test','name','Test Applicant','phone','0400000000','request_id',gen_random_uuid());
  blocked:=false; begin perform public.scholarship_action('book',body); exception when raise_exception then blocked:=true; end;
  if not blocked then raise exception 'Draft accepted a booking'; end if;
  perform public.scholarship_action('settings',(src->'settings')||'{"year":2026,"state":"closed"}');
  perform public.scholarship_action('settings',(draft->'settings')||'{"year":2027,"state":"open"}');
  perform public.scholarship_action('book',body);
  perform public.scholarship_action('book',body);
  if (select count(*) from public.scholarship_registrations where email='member@example.test' and status='confirmed')<>2 then raise exception 'Same email must be allowed in separate years'; end if;
  select * into strict r from public.scholarship_registrations where round_year=2027;
  blocked:=false; begin perform public.scholarship_action('book',body||jsonb_build_object('slot_id',second_slot)); exception when raise_exception then blocked:=true; end;
  if not blocked then raise exception 'Duplicate in round'; end if;
  perform public.scholarship_action('calendar-edit',jsonb_build_object('booking_id',r.flight_booking_id,'start_time',target+interval '15 minutes','expected_start',target));
  select * into g from public.bookings where id=r.ground_booking_id;
  select * into f from public.bookings where id=r.flight_booking_id;
  if g.start_time<>target+interval '15 minutes' or g.end_time<>f.start_time or f.end_time<>g.start_time+interval '105 minutes' or (select start_time from public.scholarship_slots where id=slot)<>g.start_time then raise exception 'Flight-origin calendar edit desynchronised pair'; end if;
  perform public.scholarship_action('calendar-edit',jsonb_build_object('booking_id',g.id,'flight_instructor_id',g.instructor_id));
  if (select instructor_id from public.bookings where id=f.id)<>g.instructor_id then raise exception 'Ground-origin change did not reach flight'; end if;
  perform set_config('test.unavailable','yes',true);
  blocked:=false; begin perform public.scholarship_action('calendar-edit',jsonb_build_object('booking_id',f.id,'start_time',target+interval '40 minutes')); exception when raise_exception then blocked:=true; end;
  if not blocked or (select start_time from public.scholarship_slots where id=slot)<>g.start_time then raise exception 'Conflict partially moved interview'; end if;
  perform set_config('test.unavailable','no',true);
  update public.bookings set ground_session_logged=true where id=g.id;
  blocked:=false; begin perform public.scholarship_action('calendar-edit',jsonb_build_object('booking_id',f.id,'start_time',target+interval '40 minutes')); exception when raise_exception then blocked:=true; end;
  if not blocked then raise exception 'Logged interview moved'; end if;
  update public.bookings set ground_session_logged=false where id=g.id;
  perform public.scholarship_action('calendar-cancel',jsonb_build_object('booking_id',f.id));
  if (select count(*) from public.bookings where id in (g.id,f.id) and status='cancelled')<>2 then raise exception 'Partial cancellation'; end if;
  perform public.scholarship_action('settings',(draft->'settings')||'{"year":2027,"state":"archived"}');
  blocked:=false; begin perform public.scholarship_action('delete-slot',jsonb_build_object('year',2027,'id',second_slot)); exception when raise_exception then blocked:=true; end;
  if not blocked then raise exception 'Archived round was mutable'; end if;
  if public.scholarship_action('admin','{"year":2026}')->'registrations'<>src->'registrations' then raise exception '2026 history changed'; end if;
end $test$;
rollback;
