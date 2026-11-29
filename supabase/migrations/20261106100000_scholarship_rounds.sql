-- Assign round ownership in place. Existing slot, registration, calendar and email IDs survive.
create table public.scholarship_rounds (
  year integer primary key check (year between 2000 and 2200),
  state text not null check (state in ('draft','open','closed','archived')),
  contact_email text not null check(contact_email ~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'),
  introduction text not null, arrival_information text not null,
  booking_from date, booking_until date,
  default_ground uuid references public.users(id), default_flight uuid references public.users(id),
  default_aircraft uuid references public.aircraft(id),
  check (booking_until >= booking_from)
);
alter table public.scholarship_rounds enable row level security;
revoke all on public.scholarship_rounds from public, anon, authenticated;
grant all on public.scholarship_rounds to service_role;
create unique index scholarship_single_open_round on public.scholarship_rounds(state) where state='open';
insert into public.scholarship_rounds(year,state,contact_email,introduction,arrival_information,default_ground,default_flight,default_aircraft)
select 2026,case when enabled then 'open' else 'closed' end,contact_email,replace(introduction,'a 45min flight','a one-hour flight'),arrival_information,
 (select mode() within group(order by ground_instructor_id) from public.scholarship_slots),
 (select mode() within group(order by flight_instructor_id) from public.scholarship_slots),
 (select mode() within group(order by aircraft_id) from public.scholarship_slots) from public.scholarship_settings;
alter table public.scholarship_slots add column round_year integer not null default 2026 references public.scholarship_rounds(year);
alter table public.scholarship_slots alter column round_year drop default;
alter table public.scholarship_slots add unique(round_year,id),add unique(round_year,start_time,ground_instructor_id,flight_instructor_id,aircraft_id);
alter table public.scholarship_registrations add column round_year integer not null default 2026;
alter table public.scholarship_registrations alter column round_year drop default;
alter table public.scholarship_registrations add foreign key(round_year,slot_id) references public.scholarship_slots(round_year,id);
alter table public.scholarship_registrations drop constraint scholarship_registrations_email_key;
create unique index scholarship_active_email_per_round on public.scholarship_registrations(round_year,email) where status='confirmed';

CREATE OR REPLACE FUNCTION public.scholarship_action(p_action text, p_payload jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare s public.scholarship_slots; r public.scholarship_registrations; cfg public.scholarship_rounds; dest public.scholarship_slots;
  yr integer := (p_payload->>'year')::integer; today date := (now() at time zone 'Australia/Sydney')::date;
  accepting boolean; entry jsonb; reg_id uuid; problems jsonb := '[]';
  v_email text; v_name text; v_phone text; v_student uuid; v_guest boolean; v_key text; v_problem text;
  v_ground public.bookings; v_flight public.bookings; v_request uuid; v_result jsonb; v_kind text;
begin
  if p_action not in ('public','admin') then
    perform pg_advisory_xact_lock(hashtextextended('scholarship:registration',0));
  end if;
  if p_action='create-round' then
    if exists(select 1 from public.scholarship_rounds where year=yr) then raise exception 'This scholarship year already exists.'; end if;
    select * into strict cfg from public.scholarship_rounds where year=(p_payload->>'copy_year')::integer;
    insert into public.scholarship_rounds(year,state,contact_email,introduction,arrival_information,default_ground,default_flight,default_aircraft)
    values(yr,'draft',cfg.contact_email,cfg.introduction,cfg.arrival_information,cfg.default_ground,cfg.default_flight,cfg.default_aircraft);
    return jsonb_build_object('year',yr);
  end if;
  if p_action in ('calendar-edit','calendar-cancel','admin') and p_payload ? 'booking_id' then
    select * into r from public.scholarship_registrations where status='confirmed' and (p_payload->>'booking_id')::uuid in (ground_booking_id,flight_booking_id);
    if not found then raise exception 'This interview is no longer booked.'; end if;
    if yr is not null and yr<>r.round_year then raise exception 'The interview belongs to another round.'; end if;
    yr:=r.round_year; reg_id:=r.id;
  end if;
  if yr is null then
    select year into yr from public.scholarship_rounds order by (state='open') desc,year desc limit 1;
  end if;
  select * into cfg from public.scholarship_rounds where year=yr;
  if not found then raise exception 'Scholarship year not found.'; end if;
  accepting := cfg.state='open' and today between coalesce(cfg.booking_from,'-infinity'::date) and coalesce(cfg.booking_until,'infinity'::date);
  if cfg.state='archived' and p_action not in ('admin','public') then raise exception 'This scholarship round is archived and read-only.'; end if;
  if p_action='calendar-cancel' then
    return public.scholarship_action('cancel',jsonb_build_object('year',yr,'id',reg_id));
  elsif p_action='calendar-edit' then
    select * into strict s from public.scholarship_slots where id=r.slot_id for update;
    if p_payload ? 'expected_start' and s.start_time<>(p_payload->>'expected_start')::timestamptz then raise exception 'The interview was moved. Reopen it to see the current time.'; end if;
    if p_payload ? 'expected_revision' and s.updated_at<>(p_payload->>'expected_revision')::timestamptz then raise exception 'This interview was edited. Reopen it before saving.'; end if;
    dest:=s;
    dest.start_time:=coalesce((p_payload->>'start_time')::timestamptz,s.start_time);
    dest.ground_instructor_id:=coalesce((p_payload->>'ground_instructor_id')::uuid,s.ground_instructor_id);
    dest.flight_instructor_id:=coalesce((p_payload->>'flight_instructor_id')::uuid,s.flight_instructor_id);
    dest.aircraft_id:=coalesce((p_payload->>'aircraft_id')::uuid,s.aircraft_id);
    if (dest.start_time,dest.ground_instructor_id,dest.flight_instructor_id,dest.aircraft_id)=(s.start_time,s.ground_instructor_id,s.flight_instructor_id,s.aircraft_id) then return '{"ok":true}'::jsonb; end if;
    select id into dest.id from public.scholarship_slots where round_year=yr and start_time=dest.start_time and id<>s.id
      and ground_instructor_id=dest.ground_instructor_id and flight_instructor_id=dest.flight_instructor_id and aircraft_id=dest.aircraft_id;
    if not found then
      dest.id:=s.id;
      update public.scholarship_slots set start_time=dest.start_time,ground_instructor_id=dest.ground_instructor_id,
        flight_instructor_id=dest.flight_instructor_id,aircraft_id=dest.aircraft_id,updated_at=clock_timestamp() where id=s.id;
    end if;
    return public.scholarship_action('reschedule',jsonb_build_object('year',yr,'id',reg_id,'slot_id',dest.id));
  elsif p_action='add-day' then
    if jsonb_typeof(p_payload->'starts') is distinct from 'array' then raise exception 'Enter the ground start times.'; end if;
    if jsonb_array_length(p_payload->'starts') not between 1 and 48 then raise exception 'Enter between 1 and 48 start times.'; end if;
    for entry in select value from jsonb_array_elements(p_payload->'starts') loop
      v_result:=public.scholarship_action('save-slot',(p_payload-'starts'-'id')||jsonb_build_object('start_time',entry));
      if v_result->>'problem' is not null then problems:=problems||jsonb_build_array(jsonb_build_object('start_time',entry,'problem',v_result->>'problem')); end if;
    end loop;
    return jsonb_build_object('problems',problems);
  end if;
  if p_action='public' then
    return jsonb_build_object('year',yr,'settings',jsonb_build_object('enabled',accepting,'contact_email',cfg.contact_email,'introduction',cfg.introduction,'arrival_information',cfg.arrival_information),'slots',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'start_time',x.start_time) order by x.start_time) from public.scholarship_slots x where x.round_year=yr and accepting and x.enabled and x.start_time>now() and private.scholarship_slot_problem(x) is null),'[]'::jsonb));
  elsif p_action='admin' then
    return jsonb_build_object('year',yr,'patterns',(select coalesce(jsonb_agg(to_jsonb(p) order by p.day desc),'[]') from (select round_year, (start_time at time zone 'Australia/Sydney')::date as day, string_agg(distinct to_char(start_time at time zone 'Australia/Sydney','HH24:MI'), ', ' order by to_char(start_time at time zone 'Australia/Sydney','HH24:MI')) as times from public.scholarship_slots group by 1,2) p),'rounds',(select jsonb_agg(jsonb_build_object('year',year,'state',state) order by year desc) from public.scholarship_rounds),'settings',to_jsonb(cfg)||jsonb_build_object('enabled',accepting),'slots',coalesce((select jsonb_agg(to_jsonb(x)||jsonb_build_object('problem',case when exists(select 1 from public.scholarship_registrations a where a.slot_id=x.id and a.status='confirmed') then null else private.scholarship_slot_problem(x) end) order by x.start_time) from public.scholarship_slots x where x.round_year=yr),'[]'::jsonb),
      'registrations',coalesce((select jsonb_agg(to_jsonb(a) order by a.created_at desc) from public.scholarship_registrations a where a.round_year=yr),'[]'::jsonb),
      'emails',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'registration_id',e.registration_id,'status',e.status,'sent_at',e.sent_at,'last_error',e.last_error) order by e.created_at desc) from public.scholarship_email_deliveries e join public.scholarship_registrations a on a.id=e.registration_id where a.round_year=yr),'[]'::jsonb),
      'instructors',coalesce((select jsonb_agg(jsonb_build_object('id',u.id,'name',u.name) order by u.name) from public.users u where u.is_active and (u.role in ('instructor','senior_instructor') or exists(select 1 from public.user_roles ur where ur.user_id=u.id and ur.role in ('instructor','senior_instructor')))),'[]'::jsonb),
      'aircraft',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'name',a.registration) order by a.registration) from public.aircraft a where a.status='serviceable' and not a.is_archived and a.id <> '00000000-0000-4000-8000-000000000001'::uuid),'[]'::jsonb));
  elsif p_action='settings' then
    if p_payload->>'state'='open' and exists(select 1 from public.scholarship_rounds where state='open' and year<>yr) then raise exception 'Close the current open round before opening this year.'; end if;
    if p_payload->>'state'='archived' and exists(select 1 from public.scholarship_registrations a join public.scholarship_slots x on x.id=a.slot_id where a.round_year=yr and a.status='confirmed' and x.start_time+interval '105 minutes'>now()) then raise exception 'Complete or reschedule upcoming interviews before archiving.'; end if;
    update public.scholarship_rounds set state=coalesce(p_payload->>'state',case when (p_payload->>'enabled')::boolean then 'open' else 'closed' end),
      booking_from=nullif(p_payload->>'booking_from','')::date,booking_until=nullif(p_payload->>'booking_until','')::date,
      default_ground=nullif(p_payload->>'default_ground','')::uuid,default_flight=nullif(p_payload->>'default_flight','')::uuid,default_aircraft=nullif(p_payload->>'default_aircraft','')::uuid,contact_email=lower(btrim(p_payload->>'contact_email')),
      introduction=left(p_payload->>'introduction',4000),arrival_information=left(p_payload->>'arrival_information',2000) where year=yr;
    return '{"ok":true}'::jsonb;
  elsif p_action='save-slot' then
    if nullif(p_payload->>'id','') is not null then
      select * into s from public.scholarship_slots where round_year=yr and id=(p_payload->>'id')::uuid for update;
      if not found then raise exception 'Time slot not found.'; end if;
      if exists(select 1 from public.scholarship_registrations where slot_id=s.id and status='confirmed') then raise exception 'Reschedule the applicant before changing a booked slot.'; end if;
    else s.id:=gen_random_uuid(); end if;
    s.start_time:=(p_payload->>'start_time')::timestamptz;
    s.ground_instructor_id:=(p_payload->>'ground_instructor_id')::uuid;
    s.flight_instructor_id:=(p_payload->>'flight_instructor_id')::uuid;
    s.aircraft_id:=(p_payload->>'aircraft_id')::uuid; s.enabled:=coalesce((p_payload->>'enabled')::boolean,true);
    if s.start_time<=now() then raise exception 'Choose a future interview time.'; end if;
    if exists(select 1 from public.scholarship_slots x where x.round_year=yr and x.start_time=s.start_time and x.id<>s.id and (x.ground_instructor_id,x.flight_instructor_id,x.aircraft_id)=(s.ground_instructor_id,s.flight_instructor_id,s.aircraft_id)) then raise exception 'A slot already exists at that time in this round.'; end if;
    insert into public.scholarship_slots(round_year,id,start_time,ground_instructor_id,flight_instructor_id,aircraft_id,enabled)
      values(yr,s.id,s.start_time,s.ground_instructor_id,s.flight_instructor_id,s.aircraft_id,s.enabled)
      on conflict(id) do update set start_time=excluded.start_time,ground_instructor_id=excluded.ground_instructor_id,flight_instructor_id=excluded.flight_instructor_id,aircraft_id=excluded.aircraft_id,enabled=excluded.enabled,updated_at=now();
    return jsonb_build_object('ok',true,'problem',private.scholarship_slot_problem(s));
  elsif p_action='delete-slot' then
    select * into s from public.scholarship_slots where round_year=yr and id=(p_payload->>'id')::uuid for update;
    if exists(select 1 from public.scholarship_registrations where slot_id=s.id) then
      raise exception 'This slot has applicant history. Disable it instead.';
    end if;
    delete from public.scholarship_slots where id=s.id; return '{"ok":true}'::jsonb;
  elsif p_action='retry-email' then
    update public.scholarship_email_deliveries set status='pending',attempts=0,next_attempt_at=now(),last_error=null where id=(p_payload->>'id')::uuid and status='failed' and registration_id in (select id from public.scholarship_registrations where round_year=yr);
    perform public.invoke_scholarship_email_worker(); return '{"ok":true}'::jsonb;
  elsif p_action in ('book','cancel','reschedule') then
    -- Serialize scholarship mutations; then take the same resource locks used by ordinary bookings.
    perform pg_advisory_xact_lock(hashtextextended('scholarship:registration',0));
    if p_action='book' then
      if not accepting then raise exception 'Scholarship bookings are currently closed.'; end if;
      v_email:=lower(btrim(p_payload->>'email')); v_name:=btrim(p_payload->>'name'); v_phone:=btrim(p_payload->>'phone'); v_request:=(p_payload->>'request_id')::uuid;
      if coalesce(length(v_name),0) not between 2 and 200 or coalesce(length(v_phone),0) not between 6 and 50 or coalesce(length(v_email),0) not between 5 and 254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' or v_request is null then raise exception 'Enter your name, a valid email address and phone number.'; end if;
      if exists(select 1 from public.scholarship_registrations where round_year=yr and email=v_email and request_id=v_request and status='cancelled') then
        raise exception 'This booking was cancelled. Start a new application to book again.';
      end if;
      select * into r from public.scholarship_registrations where round_year=yr and status='confirmed' and email=v_email for update;
      if found and r.status='confirmed' then
        if r.request_id=v_request and r.slot_id=(p_payload->>'slot_id')::uuid then
          select * into s from public.scholarship_slots where id=r.slot_id;
          return jsonb_build_object('ok',true,'start_time',s.start_time,'contact_email',cfg.contact_email,'arrival_information',cfg.arrival_information);
        end if;
        raise exception 'Only one scholarship booking per email address is allowed. Contact % to cancel or reschedule.',cfg.contact_email;
      end if;
    else
      select * into r from public.scholarship_registrations where round_year=yr and id=(p_payload->>'id')::uuid for update;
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
      select * into s from public.scholarship_slots where round_year=yr and id=(p_payload->>'slot_id')::uuid for update;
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
        insert into public.scholarship_registrations(round_year,slot_id,name,email,phone,ground_booking_id,flight_booking_id,request_id)
          values(yr,s.id,v_name,v_email,v_phone,v_ground.id,v_flight.id,v_request) returning * into r;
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
    insert into public.scholarship_email_deliveries(registration_id,payload) values(r.id,jsonb_build_object('year',yr,'name',r.name,'email',r.email,'kind',v_kind,'start_time',s.start_time,'contact_email',cfg.contact_email,'arrival_information',cfg.arrival_information));
    perform public.invoke_scholarship_email_worker();
    return jsonb_build_object('ok',true,'start_time',s.start_time,'contact_email',cfg.contact_email,'arrival_information',cfg.arrival_information);
  end if;
  raise exception 'Unknown scholarship action.';
end $function$;
