-- Run in a disposable empty database; all fixture objects are rolled back.
\set ON_ERROR_STOP on
begin;
create schema private;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid;
$$;
create function private.assert_function_permission_manifest() returns void language sql as $$select$$;
create table public.notifications(id bigserial primary key,user_id uuid,type text,metadata jsonb);
create table public.test_push_queue(notification_id bigint);
create function private.test_enqueue_push() returns trigger language plpgsql as $$
begin insert into public.test_push_queue values(new.id); return new; end;
$$;
create trigger enqueue_push after insert on public.notifications for each row execute function private.test_enqueue_push();
\ir ../../supabase/migrations/20260913100000_suppress_own_action_notifications.sql

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
insert into public.notifications(user_id,type,metadata)
select '00000000-0000-0000-0000-000000000001',kind,'{}'::jsonb
from unnest(array['supervision_assigned','supervision_changed','training_record','membership','licence_verification','booking_approval']) kind;
insert into public.notifications(user_id,type,metadata)
select '00000000-0000-0000-0000-000000000001','booking',jsonb_build_object('notification_kind',kind)
from unnest(array['booking_confirmation','recurring_booking_confirmation','booking_change','booking_cancellation']) kind;
do $$begin
 if exists(select 1 from public.notifications) or exists(select 1 from public.test_push_queue) then raise exception 'Self-actions must not reach feed or push'; end if;
end $$;

-- Same event still reaches another affected person.
insert into public.notifications(user_id,type,metadata) values('00000000-0000-0000-0000-000000000002','supervision_assigned','{}');
do $$begin
 if (select count(*) from public.notifications) <> 1 or (select count(*) from public.test_push_queue) <> 1 then raise exception 'Other recipient was suppressed'; end if;
end $$;

-- Reminders, conflict warnings and deliberate test pushes still reach the actor.
insert into public.notifications(user_id,type,metadata)
select '00000000-0000-0000-0000-000000000001',kind,'{}'::jsonb
from unnest(array['reminder','duty_break_reminder','supervision_required','conflict','system','instructor_compliance']) kind;
insert into public.notifications(user_id,type,metadata) values('00000000-0000-0000-0000-000000000001','booking','{"notification_kind":"booking_waitlist"}');
do $$begin
 if (select count(*) from public.notifications) <> 8 or (select count(*) from public.test_push_queue) <> 8 then raise exception 'Actionable alerts were suppressed'; end if;
end $$;

-- A scheduled operation has no user actor and must notify normally.
select set_config('request.jwt.claim.sub','',true);
insert into public.notifications(user_id,type,metadata) values('00000000-0000-0000-0000-000000000001','supervision_changed','{}');
do $$begin
 if (select count(*) from public.notifications) <> 9 or (select count(*) from public.test_push_queue) <> 9 then raise exception 'Automated notification was suppressed'; end if;
end $$;
rollback;
