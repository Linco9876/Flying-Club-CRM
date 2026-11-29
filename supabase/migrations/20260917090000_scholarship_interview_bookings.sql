-- The public edge endpoint exposes only available times and accepts applicant details.
-- All writes, identity matching, paired bookings and email queuing are atomic here.
create table public.scholarship_settings (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  contact_email text not null default 'bfc@bendigoflyingclub.com.au'
    check (contact_email ~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'),
  introduction text not null default 'Choose your scholarship interview time. Your interview includes a 45-minute ground session followed immediately by a one-hour flight.',
  arrival_information text not null default 'Please arrive at Bendigo Flying Club 15 minutes before your ground session.',
  updated_at timestamptz not null default now()
);
insert into public.scholarship_settings(id) values (true);
create table public.scholarship_slots (
  id uuid primary key default gen_random_uuid(),
  start_time timestamptz not null,
  ground_instructor_id uuid not null references public.users(id),
  flight_instructor_id uuid not null references public.users(id),
  aircraft_id uuid not null references public.aircraft(id),
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.scholarship_registrations (
  id uuid primary key default gen_random_uuid(),
  slot_id uuid not null references public.scholarship_slots(id),
  name text not null,
  email text not null unique check (email = lower(btrim(email))),
  phone text not null,
  status text not null default 'confirmed' check (status in ('confirmed','cancelled')),
  ground_booking_id uuid references public.bookings(id),
  flight_booking_id uuid references public.bookings(id),
  request_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index scholarship_one_applicant_per_slot on public.scholarship_registrations(slot_id) where status = 'confirmed';
create table public.scholarship_email_deliveries (
  id uuid primary key default gen_random_uuid(),
  registration_id uuid not null references public.scholarship_registrations(id),
  payload jsonb not null,
  status text not null default 'pending' check (status in ('pending','processing','sent','failed','cancelled')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  sent_at timestamptz,
  last_error text,
  created_at timestamptz not null default now()
);
alter table public.scholarship_settings enable row level security;
alter table public.scholarship_slots enable row level security;
alter table public.scholarship_registrations enable row level security;
alter table public.scholarship_email_deliveries enable row level security;
revoke all on public.scholarship_settings, public.scholarship_slots, public.scholarship_registrations, public.scholarship_email_deliveries from anon, authenticated;
grant all on public.scholarship_settings, public.scholarship_slots, public.scholarship_registrations, public.scholarship_email_deliveries to service_role;

create function private.scholarship_slot_problem(s public.scholarship_slots, p_exclude uuid default null)
returns text language plpgsql security definer set search_path = public, private, pg_temp as $$
declare v_location uuid; v_b public.bookings; v_medical jsonb; v_part record;
begin
  if not s.enabled or s.start_time <= now() then return 'This time slot is closed.'; end if;
  if exists(select 1 from public.scholarship_registrations r where r.slot_id=s.id and r.status='confirmed' and r.id is distinct from p_exclude) then return 'This time slot has already been booked.'; end if;
  select id into v_location from public.duty_clock_locations where is_active and lower(name)='bendigo' limit 1;
  if not exists(select 1 from public.aircraft where id=s.aircraft_id and status='serviceable' and not is_archived and not maintenance_grounded and id <> '00000000-0000-4000-8000-000000000001'::uuid) then return 'The assigned aircraft is unavailable.'; end if;
  for v_part in select s.ground_instructor_id instructor_id,s.start_time starts,s.start_time+interval '45 minutes' ends
    union all select s.flight_instructor_id,s.start_time+interval '45 minutes',s.start_time+interval '105 minutes'
  loop
    if not exists(select 1 from public.users u where u.id=v_part.instructor_id and u.is_active and
      (u.role in ('instructor','senior_instructor') or exists(select 1 from public.user_roles ur where ur.user_id=u.id and ur.role in ('instructor','senior_instructor')))) then return 'Select an active instructor for each component.'; end if;
    if not public.instructor_available_at_location_for_slot(v_part.instructor_id,v_part.starts,v_part.ends,v_location) then return 'An instructor is unavailable or rostered at another location.'; end if;
  end loop;
  if exists(select 1 from public.bookings b where b.deleted_at is null and b.status in ('confirmed','pending_approval','pending_supervision') and not coalesce(b.has_conflict,false)
    and not exists(select 1 from public.scholarship_registrations r where r.id=p_exclude and b.id in (r.ground_booking_id,r.flight_booking_id))
    and ((b.instructor_id=s.ground_instructor_id and b.start_time<s.start_time+interval '45 minutes' and b.end_time>s.start_time)
      or ((b.instructor_id=s.flight_instructor_id or b.aircraft_id=s.aircraft_id) and b.start_time<s.start_time+interval '105 minutes' and b.end_time>s.start_time+interval '45 minutes'))) then return 'An instructor or aircraft already has a booking during this time.'; end if;
  v_b.booking_kind:='flight'; v_b.is_guest_booking:=true; v_b.instructor_id:=s.flight_instructor_id; v_b.aircraft_id:=s.aircraft_id;
  v_medical:=private.booking_licence_medical_results(v_b,s.start_time+interval '45 minutes',s.start_time+interval '105 minutes');
  if v_medical->'instructor'->>'eligible'='false' then return 'The flight instructor does not meet the aircraft licence/medical requirements for this date.'; end if;
  return null;
end $$;
revoke all on function private.scholarship_slot_problem(public.scholarship_slots,uuid) from public,anon,authenticated,service_role;

create function public.invoke_scholarship_email_worker()
returns bigint language plpgsql security definer set search_path=public,vault,net,pg_temp as $$
declare v_secret text; v_request bigint;
begin
  select decrypted_secret into v_secret from vault.decrypted_secrets where name='notification_push_worker_secret' limit 1;
  if nullif(v_secret,'') is null then return null; end if;
  select net.http_post(url:='https://kcfjnpngnouyvcuvfleu.supabase.co/functions/v1/scholarship-booking',
    headers:=jsonb_build_object('Content-Type','application/json','X-Push-Worker-Secret',v_secret),
    body:='{"action":"process-email"}'::jsonb,timeout_milliseconds:=15000) into v_request;
  return v_request;
end $$;

create function public.scholarship_action(p_action text, p_payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path=public,private,pg_temp as $$
declare s public.scholarship_slots; r public.scholarship_registrations; cfg public.scholarship_settings;
  v_email text; v_name text; v_phone text; v_student uuid; v_guest boolean; v_key text; v_problem text;
  v_ground public.bookings; v_flight public.bookings; v_request uuid; v_result jsonb; v_kind text;
begin
  select * into cfg from public.scholarship_settings where id;
  if p_action='public' then
    return jsonb_build_object('settings',to_jsonb(cfg)-'id'-'updated_at','slots',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'start_time',x.start_time) order by x.start_time) from public.scholarship_slots x where cfg.enabled and x.enabled and x.start_time>now() and private.scholarship_slot_problem(x) is null),'[]'::jsonb));
  elsif p_action='admin' then
    return jsonb_build_object('settings',cfg,'slots',coalesce((select jsonb_agg(to_jsonb(x)||jsonb_build_object('problem',case when exists(select 1 from public.scholarship_registrations a where a.slot_id=x.id and a.status='confirmed') then null else private.scholarship_slot_problem(x) end) order by x.start_time) from public.scholarship_slots x),'[]'::jsonb),
      'registrations',coalesce((select jsonb_agg(to_jsonb(a) order by a.created_at desc) from public.scholarship_registrations a),'[]'::jsonb),
      'emails',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'registration_id',e.registration_id,'status',e.status,'sent_at',e.sent_at,'last_error',e.last_error) order by e.created_at desc) from public.scholarship_email_deliveries e),'[]'::jsonb),
      'instructors',coalesce((select jsonb_agg(jsonb_build_object('id',u.id,'name',u.name) order by u.name) from public.users u where u.is_active and (u.role in ('instructor','senior_instructor') or exists(select 1 from public.user_roles ur where ur.user_id=u.id and ur.role in ('instructor','senior_instructor')))),'[]'::jsonb),
      'aircraft',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'name',a.registration) order by a.registration) from public.aircraft a where a.status='serviceable' and not a.is_archived and a.id <> '00000000-0000-4000-8000-000000000001'::uuid),'[]'::jsonb));
  elsif p_action='settings' then
    update public.scholarship_settings set enabled=(p_payload->>'enabled')::boolean,contact_email=lower(btrim(p_payload->>'contact_email')),
      introduction=left(p_payload->>'introduction',4000),arrival_information=left(p_payload->>'arrival_information',2000),updated_at=now() where id;
    return '{"ok":true}'::jsonb;
  elsif p_action='save-slot' then
    if nullif(p_payload->>'id','') is not null then
      select * into s from public.scholarship_slots where id=(p_payload->>'id')::uuid for update;
      if not found then raise exception 'Time slot not found.'; end if;
      if exists(select 1 from public.scholarship_registrations where slot_id=s.id and status='confirmed') then raise exception 'Reschedule the applicant before changing a booked slot.'; end if;
    else s.id:=gen_random_uuid(); end if;
    s.start_time:=(p_payload->>'start_time')::timestamptz;
    s.ground_instructor_id:=(p_payload->>'ground_instructor_id')::uuid;
    s.flight_instructor_id:=(p_payload->>'flight_instructor_id')::uuid;
    s.aircraft_id:=(p_payload->>'aircraft_id')::uuid; s.enabled:=coalesce((p_payload->>'enabled')::boolean,true);
    if s.start_time<=now() then raise exception 'Choose a future interview time.'; end if;
    insert into public.scholarship_slots(id,start_time,ground_instructor_id,flight_instructor_id,aircraft_id,enabled)
      values(s.id,s.start_time,s.ground_instructor_id,s.flight_instructor_id,s.aircraft_id,s.enabled)
      on conflict(id) do update set start_time=excluded.start_time,ground_instructor_id=excluded.ground_instructor_id,flight_instructor_id=excluded.flight_instructor_id,aircraft_id=excluded.aircraft_id,enabled=excluded.enabled,updated_at=now();
    return jsonb_build_object('ok',true,'problem',private.scholarship_slot_problem(s));
  elsif p_action='delete-slot' then
    select * into s from public.scholarship_slots where id=(p_payload->>'id')::uuid for update;
    if exists(select 1 from public.scholarship_registrations where slot_id=s.id) then
      raise exception 'This slot has applicant history. Disable it instead.';
    end if;
    delete from public.scholarship_slots where id=s.id; return '{"ok":true}'::jsonb;
  elsif p_action='retry-email' then
    update public.scholarship_email_deliveries set status='pending',attempts=0,next_attempt_at=now(),last_error=null where id=(p_payload->>'id')::uuid and status='failed';
    perform public.invoke_scholarship_email_worker(); return '{"ok":true}'::jsonb;
  elsif p_action in ('book','cancel','reschedule') then
    -- Serialize scholarship mutations; then take the same resource locks used by ordinary bookings.
    perform pg_advisory_xact_lock(hashtextextended('scholarship:registration',0));
    if p_action='book' then
      if not cfg.enabled then raise exception 'Scholarship bookings are currently closed.'; end if;
      v_email:=lower(btrim(p_payload->>'email')); v_name:=btrim(p_payload->>'name'); v_phone:=btrim(p_payload->>'phone'); v_request:=(p_payload->>'request_id')::uuid;
      if coalesce(length(v_name),0) not between 2 and 200 or coalesce(length(v_phone),0) not between 6 and 50 or coalesce(length(v_email),0) not between 5 and 254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' or v_request is null then raise exception 'Enter your name, a valid email address and phone number.'; end if;
      select * into r from public.scholarship_registrations where email=v_email for update;
      if found and r.status='confirmed' then
        if r.request_id=v_request and r.slot_id=(p_payload->>'slot_id')::uuid then
          select * into s from public.scholarship_slots where id=r.slot_id;
          return jsonb_build_object('ok',true,'start_time',s.start_time,'contact_email',cfg.contact_email,'arrival_information',cfg.arrival_information);
        end if;
        raise exception 'Only one scholarship booking per email address is allowed. Contact % to cancel or reschedule.',cfg.contact_email;
      end if;
    else
      select * into r from public.scholarship_registrations where id=(p_payload->>'id')::uuid for update;
      if not found or r.status<>'confirmed' then raise exception 'This interview is no longer booked.'; end if;
      if exists(select 1 from public.bookings where id in (r.ground_booking_id,r.flight_booking_id) and (flight_logged or ground_session_logged or status='completed')) then raise exception 'An interview with logged activity cannot be cancelled or rescheduled.'; end if;
      perform set_config('bfc.scholarship_registration',r.id::text,true);
    end if;
    if p_action='cancel' then
      select * into s from public.scholarship_slots where id=r.slot_id;
      update public.bookings set status='cancelled',cancelled_at=now(),cancellation_notes='Scholarship interview cancelled by administrator',updated_at=now() where id in (r.ground_booking_id,r.flight_booking_id);
      update public.scholarship_registrations set status='cancelled',updated_at=now() where id=r.id returning * into r;
      v_kind:='cancelled';
    else
      select * into s from public.scholarship_slots where id=(p_payload->>'slot_id')::uuid for update;
      if not found then raise exception 'Time slot not found.'; end if;
      for v_key in select distinct k from (values ('aircraft:'||s.aircraft_id),('instructor:'||s.ground_instructor_id),('instructor:'||s.flight_instructor_id),
        (case when p_action='reschedule' then 'aircraft:'||(select aircraft_id from public.bookings where id=r.flight_booking_id) end),
        (case when p_action='reschedule' then 'instructor:'||(select instructor_id from public.bookings where id=r.ground_booking_id) end),
        (case when p_action='reschedule' then 'instructor:'||(select instructor_id from public.bookings where id=r.flight_booking_id) end)) locks(k) where k is not null order by k
      loop perform pg_advisory_xact_lock(hashtextextended(v_key,0)); end loop;
      v_problem:=private.scholarship_slot_problem(s,r.id);
      if v_problem is not null then raise exception '%',v_problem; end if;
      if p_action='book' then
        select id into v_student from public.users where lower(btrim(email))=v_email and portal_access_scope<>'guest_placeholder' order by created_at limit 1;
        v_guest:=v_student is null;
        if v_guest then select id into v_student from public.users where portal_access_scope='guest_placeholder' order by created_at limit 1; end if;
        if v_student is null then raise exception 'Guest bookings are not configured. Please contact the club.'; end if;
        insert into public.bookings(student_id,instructor_id,start_time,end_time,payment_type,notes,booking_kind,is_guest_booking,guest_name,guest_email,guest_phone)
          values(v_student,s.ground_instructor_id,s.start_time,s.start_time+interval '45 minutes','Scholarship','Bendigo Flying Club Scholarship — ground interview','ground',v_guest,case when v_guest then v_name end,case when v_guest then v_email end,case when v_guest then v_phone end) returning * into v_ground;
        insert into public.bookings(student_id,instructor_id,aircraft_id,start_time,end_time,payment_type,notes,booking_kind,is_guest_booking,guest_name,guest_email,guest_phone)
          values(v_student,s.flight_instructor_id,s.aircraft_id,s.start_time+interval '45 minutes',s.start_time+interval '105 minutes','Scholarship','Bendigo Flying Club Scholarship — flying interview','flight',v_guest,case when v_guest then v_name end,case when v_guest then v_email end,case when v_guest then v_phone end) returning * into v_flight;
        insert into public.scholarship_registrations(slot_id,name,email,phone,ground_booking_id,flight_booking_id,request_id)
          values(s.id,v_name,v_email,v_phone,v_ground.id,v_flight.id,v_request)
          on conflict(email) do update set slot_id=excluded.slot_id,name=excluded.name,phone=excluded.phone,status='confirmed',ground_booking_id=excluded.ground_booking_id,flight_booking_id=excluded.flight_booking_id,request_id=excluded.request_id,updated_at=now() returning * into r;
        v_kind:='confirmed';
      else
        update public.bookings set status='cancelled' where id in (r.ground_booking_id,r.flight_booking_id);
        update public.bookings set instructor_id=s.ground_instructor_id,start_time=s.start_time,end_time=s.start_time+interval '45 minutes',status='confirmed',updated_at=now() where id=r.ground_booking_id returning * into v_ground;
        update public.bookings set instructor_id=s.flight_instructor_id,aircraft_id=s.aircraft_id,start_time=s.start_time+interval '45 minutes',end_time=s.start_time+interval '105 minutes',status='confirmed',updated_at=now() where id=r.flight_booking_id returning * into v_flight;
        update public.scholarship_registrations set slot_id=s.id,updated_at=now() where id=r.id returning * into r;
        v_kind:='rescheduled';
      end if;
      if v_ground.status<>'confirmed' or v_flight.status<>'confirmed' or coalesce(v_ground.has_conflict,false) or coalesce(v_flight.has_conflict,false) then raise exception 'Both components must be available for immediate confirmation. Please choose another time or contact the club.'; end if;
    end if;
    -- Replace the two ordinary guest emails with one complete interview itinerary.
    update public.guest_booking_email_deliveries set status='cancelled',suppression_reason='Combined scholarship interview email' where booking_id in (r.ground_booking_id,r.flight_booking_id) and status in ('pending','retry');
    -- A new itinerary supersedes an unsent confirmation for the previous time.
    update public.scholarship_email_deliveries set status='cancelled',last_error='Superseded by a newer interview update' where registration_id=r.id and status in ('pending','failed');
    insert into public.scholarship_email_deliveries(registration_id,payload) values(r.id,jsonb_build_object('name',r.name,'email',r.email,'kind',v_kind,'start_time',s.start_time,'contact_email',cfg.contact_email,'arrival_information',cfg.arrival_information));
    perform public.invoke_scholarship_email_worker();
    return jsonb_build_object('ok',true,'start_time',s.start_time,'contact_email',cfg.contact_email,'arrival_information',cfg.arrival_information);
  end if;
  raise exception 'Unknown scholarship action.';
end $$;

create function private.protect_scholarship_booking_pair()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare v_id uuid;
begin
  select id into v_id from public.scholarship_registrations where status='confirmed' and old.id in (ground_booking_id,flight_booking_id);
  if v_id is null or current_setting('bfc.scholarship_registration',true)=v_id::text then
    if tg_op='DELETE' then return old; else return new; end if;
  end if;
  if tg_op='DELETE' then raise exception 'Cancel this paired interview from the Scholarship admin page.'; end if;
  if (new.start_time,new.end_time,new.instructor_id,new.aircraft_id,new.student_id,new.deleted_at,new.is_guest_booking,new.guest_email,new.guest_name,new.guest_phone) is distinct from (old.start_time,old.end_time,old.instructor_id,old.aircraft_id,old.student_id,old.deleted_at,old.is_guest_booking,old.guest_email,old.guest_name,old.guest_phone)
     or new.status in ('cancelled','no-show') then raise exception 'Manage this paired interview from the Scholarship admin page.'; end if;
  return new;
end $$;
create trigger aaa_protect_scholarship_booking_pair before update or delete on public.bookings for each row execute function private.protect_scholarship_booking_pair();
revoke all on function private.protect_scholarship_booking_pair() from public,anon,authenticated,service_role;

create function public.claim_scholarship_emails()
returns setof public.scholarship_email_deliveries language sql security definer set search_path=public,pg_temp as $$
  with due as (select id from public.scholarship_email_deliveries where (status='pending' or (status='processing' and next_attempt_at<now())) and next_attempt_at<=now() and attempts<8 order by created_at for update skip locked limit 10)
  update public.scholarship_email_deliveries e set status='processing',attempts=e.attempts+1,next_attempt_at=now()+interval '5 minutes' from due where e.id=due.id returning e.*;
$$;
revoke all on function public.scholarship_action(text,jsonb), public.invoke_scholarship_email_worker(), public.claim_scholarship_emails() from public,anon,authenticated;
grant execute on function public.scholarship_action(text,jsonb), public.invoke_scholarship_email_worker(), public.claim_scholarship_emails() to service_role;
insert into private.function_permission_manifest(signature,function_name,classification,allowed_roles,security_definer,fixed_search_path,rationale,reviewed_at) values
 ('public.scholarship_action(p_action text, p_payload jsonb)','scholarship_action','service_worker',array['service_role'],true,true,'Edge-only scholarship operations. Admin actions require an independently verified AAL2 administrator; public actions return only times and confirmation.',date '2026-09-17'),
 ('public.invoke_scholarship_email_worker()','invoke_scholarship_email_worker','service_worker',array['service_role'],true,true,'Service-only signed scholarship outbox dispatcher.',date '2026-09-17'),
 ('public.claim_scholarship_emails()','claim_scholarship_emails','service_worker',array['service_role'],true,true,'Service-only atomic claim with bounded retries.',date '2026-09-17');
select cron.schedule('process-scholarship-emails','*/5 * * * *','select public.invoke_scholarship_email_worker()');
create table private.scholarship_request_limits (key text primary key, started_at timestamptz not null, attempts integer not null);
revoke all on private.scholarship_request_limits from public,anon,authenticated,service_role;
create function public.scholarship_rate_limit(p_key text) returns boolean language plpgsql security definer set search_path=private,pg_temp as $$
declare v_count integer;
begin
  delete from private.scholarship_request_limits where started_at<now()-interval '1 day';
  insert into private.scholarship_request_limits(key,started_at,attempts) values(p_key,now(),1)
  on conflict(key) do update set attempts=case when scholarship_request_limits.started_at<now()-interval '10 minutes' then 1 else scholarship_request_limits.attempts+1 end,
    started_at=case when scholarship_request_limits.started_at<now()-interval '10 minutes' then now() else scholarship_request_limits.started_at end
  returning attempts into v_count;
  return v_count<=12;
end $$;
revoke all on function public.scholarship_rate_limit(text) from public,anon,authenticated;
grant execute on function public.scholarship_rate_limit(text) to service_role;
insert into private.function_permission_manifest(signature,function_name,classification,allowed_roles,security_definer,fixed_search_path,rationale,reviewed_at) values
 ('public.scholarship_rate_limit(p_key text)','scholarship_rate_limit','service_worker',array['service_role'],true,true,'Service-only atomic public booking request throttle keyed by an edge-computed IP hash.',date '2026-09-17');
select private.assert_function_permission_manifest();
