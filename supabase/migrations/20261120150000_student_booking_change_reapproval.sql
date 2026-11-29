-- Keep approval enforcement server-side for drag, edit and recurring updates.
create or replace function private.require_booking_change_reapproval()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or auth.uid() is distinct from old.student_id
    or public.current_user_has_staff_role() then return new; end if;

  if old.deleted_at is not null or new.deleted_at is not null
    or old.status in ('completed','cancelled','no-show')
    or new.status in ('cancelled','no-show') then return new; end if;

  if old.instructor_id is not null or new.instructor_id is not null then
    if old.start_time is distinct from new.start_time
      or old.end_time is distinct from new.end_time
      or old.instructor_id is distinct from new.instructor_id then
      if new.instructor_id is null then
        raise exception 'Ask your instructor to change this lesson to a booking without an instructor.';
      end if;
      new.status := 'pending_approval';
    elsif old.status = 'pending_approval' and new.status <> 'pending_approval' then
      raise exception 'Your instructor must approve this booking.';
    end if;
  end if;
  return new;
end $$;

create trigger ab_require_booking_change_reapproval
before update on public.bookings for each row
execute function private.require_booking_change_reapproval();

create or replace function private.notify_booking_change_reapproval()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() = new.student_id and not public.current_user_has_staff_role()
    and new.deleted_at is null and new.status = 'pending_approval'
    and new.instructor_id is not null
    and (old.start_time is distinct from new.start_time
      or old.end_time is distinct from new.end_time
      or old.instructor_id is distinct from new.instructor_id) then
    -- Retain prior requests, but retire stale actions (including the old instructor).
    update public.notifications set is_read = true
      where booking_id = new.id and type = 'booking_approval' and not is_read;
    perform public.notify_instructor_booking_request(new.id);
  end if;
  return new;
end $$;

create trigger notify_booking_change_reapproval
after update on public.bookings for each row
execute function private.notify_booking_change_reapproval();

revoke all on function private.require_booking_change_reapproval() from public, anon, authenticated;
revoke all on function private.notify_booking_change_reapproval() from public, anon, authenticated;
