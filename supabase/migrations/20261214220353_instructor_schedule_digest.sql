-- A schedule belongs to the instructor and local calendar day. Deleting any
-- individual booking must not delete the schedule's delivery history.
alter table public.participant_booking_emails
  alter column booking_id drop not null,
  alter column start_time drop not null,
  add column schedule_date date,
  drop constraint participant_booking_emails_kind_check,
  add constraint participant_booking_emails_kind_check
    check (kind in ('confirmation','day_prior_reminder','instructor_schedule')),
  add constraint participant_booking_emails_scope_check check (
    (kind='instructor_schedule' and schedule_date is not null and booking_id is null and start_time is null)
    or (kind<>'instructor_schedule' and schedule_date is null and booking_id is not null and start_time is not null)
  );

create unique index participant_instructor_schedule_day_idx
  on public.participant_booking_emails(recipient_id,schedule_date) where kind='instructor_schedule';

-- Reuse the same recipients and opt-in rules for both kinds of reminder.
create view private.tomorrow_participant_schedule as
select r.*,
  bool_or(
    b.instructor_id is not distinct from r.recipient_id or coalesce(u.role::text in ('instructor','senior_instructor','cfi'),false)
      or coalesce(u.is_senior_instructor,false) or exists (
        select 1 from public.user_roles ur where ur.user_id=u.id
          and ur.role::text in ('instructor','senior_instructor','cfi')
      )
  ) over (partition by r.recipient_id) as uses_schedule,
  case when b.booking_kind='ground' then 'Ground session'
    else coalesce(nullif(concat_ws(' ',b.private_aircraft_registration,b.private_aircraft_type),''),
      r.aircraft_label,'Aircraft to be advised') end as schedule_aircraft_label,
  case when b.is_guest_booking then coalesce(nullif(b.guest_name,''),'Guest') else pilot.name end as pilot_name,
  case when b.has_conflict then 'Waitlisted'
    when b.status='pending_approval' then 'Pending approval'
    when b.status='pending_supervision' then 'Pending supervision' end as booking_status
from private.booking_email_recipients r
join public.bookings b on b.id=r.booking_id
join public.users u on u.id=r.recipient_id
left join public.users pilot on pilot.id=b.student_id
where r.start_time >= ((now() at time zone 'Australia/Sydney')::date+1)::timestamp at time zone 'Australia/Sydney'
  and r.start_time < ((now() at time zone 'Australia/Sydney')::date+2)::timestamp at time zone 'Australia/Sydney';
revoke all on private.tomorrow_participant_schedule from public, anon, authenticated;

create or replace function public.claim_participant_booking_emails() returns table(delivery_id uuid, attempt integer)
language plpgsql security definer set search_path='' as $$
begin
  insert into public.participant_booking_emails(booking_id,recipient_id,kind,start_time)
  select booking_id,recipient_id,'day_prior_reminder',start_time from private.tomorrow_participant_schedule r
  where not r.uses_schedule and private.guest_booking_reminder_scheduled_for(r.start_time)<=now()
    and exists(select 1 from public.notification_settings where email_notifications_enabled and booking_reminder_24h_enabled)
  on conflict do nothing;
  update public.participant_booking_emails set status='failed',last_error='Delivery attempts exhausted'
    where kind<>'instructor_schedule' and attempts>=5 and status='processing' and next_attempt_at<=now();
  return query with due as (
    select d.id from public.participant_booking_emails d
    where d.kind<>'instructor_schedule' and d.status in ('pending','processing') and d.attempts<5 and d.next_attempt_at<=now()
      and (d.kind='confirmation' or not exists(select 1 from public.participant_booking_emails c
        where c.booking_id=d.booking_id and c.recipient_id=d.recipient_id and c.start_time=d.start_time
        and c.kind='confirmation' and c.status in ('pending','processing')))
    order by d.next_attempt_at,d.id limit 30 for update of d skip locked
  ) update public.participant_booking_emails d set status='processing', attempts=d.attempts+1,
    next_attempt_at=now()+interval '15 minutes' from due where d.id=due.id returning d.id,d.attempts;
end $$;

create or replace function public.participant_booking_email_details(p_id uuid,p_attempt integer)
returns table(kind text, start_time timestamptz,end_time timestamptz,email text,recipient_name text,
  instructor_name text,aircraft_label text,location text)
language sql stable security definer set search_path='' as $$
  select d.kind,r.start_time,r.end_time,r.email,r.recipient_name,r.instructor_name,
    coalesce(r.aircraft_label,case when r.booking_kind='ground' then 'Ground session' else 'To be advised' end),r.location
  from public.participant_booking_emails d join private.booking_email_recipients r
    on r.booking_id=d.booking_id and r.recipient_id=d.recipient_id and r.start_time=d.start_time
  where d.id=p_id and d.attempts=p_attempt and d.status='processing'
    and exists(select 1 from public.notification_settings where email_notifications_enabled
      and case d.kind when 'confirmation' then booking_confirmation_enabled else booking_reminder_24h_enabled end)
    and (d.kind='confirmation' or (exists(select 1 from private.tomorrow_participant_schedule tomorrow
      where tomorrow.booking_id=d.booking_id and tomorrow.recipient_id=d.recipient_id and not tomorrow.uses_schedule)
      and not exists(select 1 from public.participant_booking_emails c where c.booking_id=d.booking_id
        and c.recipient_id=d.recipient_id and c.kind='confirmation' and c.sent_at>now()-interval '12 hours')));
$$;
create function public.claim_instructor_schedule_emails() returns table(delivery_id uuid, attempt integer)
language plpgsql security definer set search_path='' as $$
declare
  local_tomorrow date := (now() at time zone 'Australia/Sydney')::date+1;
  tomorrow_start timestamptz := local_tomorrow::timestamp at time zone 'Australia/Sydney';
  tomorrow_end timestamptz := (local_tomorrow+1)::timestamp at time zone 'Australia/Sydney';
begin
  if private.guest_booking_reminder_scheduled_for(tomorrow_start)<=now()
    and exists(select 1 from public.notification_settings where email_notifications_enabled and booking_reminder_24h_enabled) then
    insert into public.participant_booking_emails(recipient_id,kind,schedule_date)
    select distinct r.recipient_id,'instructor_schedule',local_tomorrow from private.tomorrow_participant_schedule r
    where r.uses_schedule
      -- Honour any individual reminders already sent on the day of cutover.
      and not exists(select 1 from public.participant_booking_emails sent
        where sent.recipient_id=r.recipient_id and sent.kind='day_prior_reminder' and sent.status='sent'
          and sent.start_time>=tomorrow_start and sent.start_time<tomorrow_end)
    on conflict do nothing;
  end if;

  update public.participant_booking_emails set status='suppressed',last_error='Schedule date has passed'
    where kind='instructor_schedule' and status in ('pending','processing') and schedule_date<local_tomorrow
      and next_attempt_at<=now();
  update public.participant_booking_emails set status='failed',last_error='Delivery attempts exhausted'
    where kind='instructor_schedule' and attempts>=5 and status='processing' and next_attempt_at<=now();

  return query with due as (
    select d.id from public.participant_booking_emails d
    where d.kind='instructor_schedule' and d.schedule_date=local_tomorrow
      and d.status in ('pending','processing') and d.attempts<5 and d.next_attempt_at<=now()
    order by d.next_attempt_at,d.id limit 30 for update of d skip locked
  ) update public.participant_booking_emails d set status='processing',attempts=d.attempts+1,
    next_attempt_at=now()+interval '10 minutes' from due where d.id=due.id returning d.id,d.attempts;
end $$;

create function public.instructor_schedule_email_details(p_id uuid,p_attempt integer)
returns table(schedule_date date,email text,recipient_name text,bookings jsonb)
language sql stable security definer set search_path='' as $$
  select d.schedule_date,r.email,r.recipient_name,
    jsonb_agg(jsonb_build_object(
      'startTime',r.start_time,'endTime',r.end_time,
      'aircraftLabel',r.schedule_aircraft_label,
      'pilotName',r.pilot_name,'location',r.location,'status',r.booking_status
    ) order by r.start_time,r.end_time,r.booking_id)
  from public.participant_booking_emails d
  join private.tomorrow_participant_schedule r on r.recipient_id=d.recipient_id and r.uses_schedule
  where d.id=p_id and d.kind='instructor_schedule' and d.attempts=p_attempt and d.status='processing'
    and d.schedule_date=(now() at time zone 'Australia/Sydney')::date+1
    and exists(select 1 from public.notification_settings where email_notifications_enabled and booking_reminder_24h_enabled)
  group by d.schedule_date,r.email,r.recipient_name;
$$;

revoke all on function public.claim_instructor_schedule_emails(), public.instructor_schedule_email_details(uuid,integer)
  from public, anon, authenticated;
grant execute on function public.claim_instructor_schedule_emails(), public.instructor_schedule_email_details(uuid,integer)
  to service_role;

insert into private.function_permission_manifest
  (signature,function_name,classification,allowed_roles,security_definer,fixed_search_path,rationale,reviewed_at)
values
  ('public.claim_instructor_schedule_emails()','claim_instructor_schedule_emails','service_worker',
   array['service_role'],true,true,'Claim one opt-in instructor schedule per Bendigo calendar day.',current_date),
  ('public.instructor_schedule_email_details(p_id uuid, p_attempt integer)','instructor_schedule_email_details','service_worker',
   array['service_role'],true,true,'Read current bookings and opt-in for a claimed instructor schedule.',current_date);

select private.assert_function_permission_manifest();
