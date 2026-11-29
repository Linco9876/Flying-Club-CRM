-- The launcher runs this inside the dedicated local beta database container.
begin;
do $$ begin
  if current_setting('bfc.portal_beta', true) is distinct from 'enabled' then
    raise exception 'This seed is for the local portal beta only';
  end if;
end $$;

-- Keep scheduled operations idle in the local copy.
do $$ begin
  if to_regclass('cron.job') is not null then
    perform cron.alter_job(jobid, active := false) from cron.job where active;
  end if;
end $$;

insert into public.organisation_settings (club_name, contact_email, booking_day_start, booking_day_end)
select 'Bendigo Flying Club Beta', 'club@bfc-beta.test', '06:00', '20:00'
where not exists (select 1 from public.organisation_settings);

update public.organisation_settings
set club_name = 'Bendigo Flying Club Beta', contact_email = 'club@bfc-beta.test',
    booking_day_start = '06:00', booking_day_end = '20:00'
where club_name in ('My Flying Club', 'Bendigo Flying Club');

insert into public.aircraft (id, registration, make, model, type, hourly_rate, total_hours)
values
  ('bfc00000-0000-4000-8000-000000000001', '24-9001', 'Tecnam', 'P92', 'single-engine', 210, 632.4),
  ('bfc00000-0000-4000-8000-000000000002', '24-9002', 'Tecnam', 'P92', 'single-engine', 210, 510.2),
  ('bfc00000-0000-4000-8000-000000000003', 'VH-ZBX', 'Piper', 'Archer', 'single-engine', 290, 820.6)
on conflict (id) do nothing;

insert into public.flight_types (id, name, description, display_order)
values ('bfc00000-0000-4000-8000-000000000010', 'PAYG', 'Sample pay as you go flight', 1)
on conflict do nothing;

insert into public.payment_methods (id, name, active)
values ('bfc00000-0000-4000-8000-000000000011', 'Cash', true)
on conflict do nothing;

insert into public.training_courses (id, title, description, status, created_by)
select 'bfc00000-0000-4000-8000-000000000020', 'Beta introductory flying course',
       'A sample course for trying portal workflows.', 'published', id
from public.users where email = 'admin@bfc-beta.test'
on conflict do nothing;

insert into public.bookings (id, student_id, instructor_id, aircraft_id, start_time, end_time,
                             payment_type, status, booking_kind, notes)
select sample.id, pilot.id, case when sample.dual then instructor.id end, sample.aircraft,
       (today.value + sample.starts_at) at time zone 'Australia/Sydney',
       (today.value + sample.ends_at) at time zone 'Australia/Sydney',
       'Cash', 'confirmed', 'flight', sample.description
from (values
  ('bfc00000-0000-4000-8000-000000000030'::uuid, 'bfc00000-0000-4000-8000-000000000001'::uuid,
   time '10:00', time '11:00', true, 'Beta flight lesson'),
  ('bfc00000-0000-4000-8000-000000000031'::uuid, 'bfc00000-0000-4000-8000-000000000002'::uuid,
   time '12:00', time '13:30', false, 'Beta solo hire')
) as sample(id, aircraft, starts_at, ends_at, dual, description)
cross join (select (now() at time zone 'Australia/Sydney')::date as value) today
cross join public.users pilot cross join public.users instructor
where pilot.email = case when sample.dual then 'student@bfc-beta.test' else 'pilot@bfc-beta.test' end
  and instructor.email = 'instructor@bfc-beta.test'
on conflict (id) do nothing;

commit;
