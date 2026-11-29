-- Action confirmations belong to the other affected people. Do this before
-- insertion so the actor gets neither a bell item nor a queued phone push.
create or replace function private.suppress_own_action_notification()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.user_id = auth.uid() and (
    new.type in (
      'supervision_assigned', 'supervision_changed',
      'training_record', 'membership', 'licence_verification', 'booking_approval'
    )
    or (new.type = 'booking' and new.metadata->>'notification_kind' in (
      'booking_confirmation', 'recurring_booking_confirmation',
      'booking_change', 'booking_cancellation'
    ))
  ) then
    return null;
  end if;
  -- No authenticated actor means an automated event, not a self-action.
  -- Conflict/waitlist, supervision-required, duty and maintenance alerts are
  -- actionable outcomes rather than redundant confirmations and still arrive.
  return new;
end;
$$;

revoke all on function private.suppress_own_action_notification()
  from public, anon, authenticated, service_role;

create trigger a_suppress_own_action_notification
before insert on public.notifications
for each row execute function private.suppress_own_action_notification();

select private.assert_function_permission_manifest();
