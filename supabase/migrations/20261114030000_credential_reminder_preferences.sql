-- Notification preferences only. Never consulted by booking eligibility.
create table public.credential_reminder_preferences (
  user_id uuid not null references public.users(id) on delete cascade,
  notice_key text not null check (notice_key in ('raaus-membership','bfr:raaus','bfr:casa') or notice_key like 'medical:%'),
  label text not null check (length(label) between 1 and 200),
  dismissed boolean not null default false,
  remind_after timestamptz,
  updated_at timestamptz not null default now(),
  primary key (user_id, notice_key)
);
alter table public.credential_reminder_preferences enable row level security;
create policy "Members manage their own credential reminders" on public.credential_reminder_preferences
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.credential_reminder_preferences from anon;
grant select,insert,update,delete on public.credential_reminder_preferences to authenticated;
grant all on public.credential_reminder_preferences to service_role;
comment on table public.credential_reminder_preferences is 'Routine reminder visibility only; does not confer or extend any flying qualification.';
