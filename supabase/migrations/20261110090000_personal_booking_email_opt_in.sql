alter table public.user_preferences
  add column booking_email_opt_in boolean not null default false;

create table public.participant_booking_emails (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete cascade,
  recipient_id uuid not null references public.users(id) on delete cascade,
  kind text not null check (kind in ('confirmation','day_prior_reminder')),
  start_time timestamptz not null,
  status text not null default 'pending' check (status in ('pending','processing','sent','suppressed','failed')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  sent_at timestamptz,
  provider_message_id text,
  last_error text,
  unique (booking_id,recipient_id,kind,start_time)
);
alter table public.participant_booking_emails enable row level security;
revoke all on public.participant_booking_emails from public, anon, authenticated;
grant select, update on public.participant_booking_emails to service_role;
create index participant_booking_emails_due_idx on public.participant_booking_emails(next_attempt_at)
  where status in ('pending','processing');

-- Reused at enqueue and delivery. An instructor on a guest flight may opt in
-- independently of the guest. Voucher recipients already have a dedicated sender.
create view private.booking_email_recipients as
select b.id booking_id, b.start_time, b.end_time, b.location, b.booking_kind,
  p.user_id recipient_id, u.email, u.name recipient_name, i.name instructor_name,
  coalesce(nullif(concat_ws(' ',a.registration,a.make,a.model),''),
           nullif(concat_ws(' ',b.private_aircraft_registration,b.private_aircraft_type),'')) aircraft_label
from public.user_preferences p
join public.users u on u.id=p.user_id and u.is_active and nullif(trim(u.email),'') is not null
join public.bookings b on b.instructor_id=u.id or
  (b.student_id=u.id and not b.is_guest_booking and b.trial_flight_voucher_id is null)
left join public.aircraft a on a.id=b.aircraft_id
left join public.users i on i.id=b.instructor_id
where p.booking_email_opt_in and b.deleted_at is null and b.start_time>now()
  and b.status not in ('cancelled','completed','no-show')
  and not (coalesce(b.is_guest_booking,false) and lower(trim(coalesce(b.guest_email,'')))=lower(trim(u.email)));
revoke all on private.booking_email_recipients from public, anon, authenticated;

create function private.queue_participant_booking_confirmation() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into public.participant_booking_emails(booking_id,recipient_id,kind,start_time)
  select booking_id,recipient_id,'confirmation',start_time from private.booking_email_recipients r
  where r.booking_id=new.id and r.recipient_id is distinct from auth.uid()
    and (tg_op='INSERT' or (r.recipient_id is distinct from old.student_id and r.recipient_id is distinct from old.instructor_id))
    and exists(select 1 from public.notification_settings where email_notifications_enabled and booking_confirmation_enabled)
  on conflict do nothing;
  return new;
end $$;
revoke all on function private.queue_participant_booking_confirmation() from public, anon, authenticated;
create trigger participant_booking_confirmation after insert or update of student_id,instructor_id on public.bookings
for each row execute function private.queue_participant_booking_confirmation();

create function public.claim_participant_booking_emails() returns table(delivery_id uuid, attempt integer)
language plpgsql security definer set search_path='' as $$
begin
  insert into public.participant_booking_emails(booking_id,recipient_id,kind,start_time)
  select booking_id,recipient_id,'day_prior_reminder',start_time from private.booking_email_recipients r
  where r.start_time >= ((now() at time zone 'Australia/Sydney')::date+1)::timestamp at time zone 'Australia/Sydney'
    and r.start_time < ((now() at time zone 'Australia/Sydney')::date+2)::timestamp at time zone 'Australia/Sydney'
    and private.guest_booking_reminder_scheduled_for(r.start_time)<=now()
    and exists(select 1 from public.notification_settings where email_notifications_enabled and booking_reminder_24h_enabled)
  on conflict do nothing;
  update public.participant_booking_emails set status='failed',last_error='Delivery attempts exhausted'
    where attempts>=5 and status='processing' and next_attempt_at<=now();
  return query with due as (
    select d.id from public.participant_booking_emails d
    where d.status in ('pending','processing') and d.attempts<5 and d.next_attempt_at<=now()
      and (d.kind='confirmation' or not exists(select 1 from public.participant_booking_emails c
        where c.booking_id=d.booking_id and c.recipient_id=d.recipient_id and c.start_time=d.start_time
        and c.kind='confirmation' and c.status in ('pending','processing')))
    order by d.next_attempt_at,d.id limit 30 for update of d skip locked
  ) update public.participant_booking_emails d set status='processing', attempts=d.attempts+1,
    next_attempt_at=now()+interval '15 minutes' from due where d.id=due.id returning d.id,d.attempts;
end $$;

create function public.participant_booking_email_details(p_id uuid,p_attempt integer)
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
    and (d.kind='confirmation' or ((r.start_time at time zone 'Australia/Sydney')::date=(now() at time zone 'Australia/Sydney')::date+1
      and not exists(select 1 from public.participant_booking_emails c where c.booking_id=d.booking_id
        and c.recipient_id=d.recipient_id and c.kind='confirmation' and c.sent_at>now()-interval '12 hours')));
$$;
revoke all on function public.claim_participant_booking_emails(), public.participant_booking_email_details(uuid,integer) from public, anon, authenticated;
grant execute on function public.claim_participant_booking_emails(), public.participant_booking_email_details(uuid,integer) to service_role;

insert into private.function_permission_manifest
  (signature,function_name,classification,allowed_roles,security_definer,fixed_search_path,rationale,reviewed_at)
values
  ('public.claim_participant_booking_emails()','claim_participant_booking_emails','service_worker',
   array['service_role'],true,true,'Reserve due opt-in booking emails for the authenticated delivery worker.',current_date),
  ('public.participant_booking_email_details(p_id uuid, p_attempt integer)','participant_booking_email_details','service_worker',
   array['service_role'],true,true,'Recheck current booking, recipient and email preferences immediately before delivery.',current_date);

select private.assert_function_permission_manifest();
