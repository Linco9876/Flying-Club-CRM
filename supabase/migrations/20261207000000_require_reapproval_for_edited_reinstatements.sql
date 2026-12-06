-- Apply the lesson-change approval rule to edits that also reinstate the booking.
create or replace function private.require_booking_change_reapproval()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or auth.uid() is distinct from old.student_id
    or public.current_user_has_staff_role() then return new; end if;

  if new.deleted_at is not null or old.status = 'completed'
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
