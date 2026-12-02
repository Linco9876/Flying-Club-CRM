-- Answer the directory's activity columns without sending lesson and flight history to the browser.
create function public.get_member_directory_activity()
returns table (
  user_id uuid,
  last_flight timestamptz,
  training_record_count bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  with latest_flights as (
    select participant.user_id, max(log.start_time) as last_flight
    from public.flight_logs log
    cross join lateral (values (log.student_id), (log.instructor_id)) participant(user_id)
    where participant.user_id is not null
      and log.start_time is not null
      and (select public.current_user_has_staff_role())
    group by participant.user_id
  ),
  cancelled_drafts as (
    select review.source_training_record_id
    from public.flight_review_records review
    join public.training_records record
      on record.id = review.source_training_record_id
      and record.status = 'draft'
      and record.is_flight_review
    where (select public.current_user_has_staff_role())
    group by review.source_training_record_id
    having bool_and(review.status is not distinct from 'cancelled')
  ),
  record_counts as (
    select record.student_id as user_id, count(*) as training_record_count
    from public.training_records record
    left join cancelled_drafts cancelled on cancelled.source_training_record_id = record.id
    where record.student_id is not null
      and cancelled.source_training_record_id is null
      and (select public.current_user_has_staff_role())
    group by record.student_id
  )
  select coalesce(flight.user_id, records.user_id),
    flight.last_flight, coalesce(records.training_record_count, 0)
  from latest_flights flight
  full join record_counts records using (user_id);
$$;

revoke all on function public.get_member_directory_activity() from public, anon, authenticated, service_role;
grant execute on function public.get_member_directory_activity() to authenticated;

insert into private.function_permission_manifest (
  signature, function_name, classification, allowed_roles, security_definer, fixed_search_path, rationale, reviewed_at
) values (
  'public.get_member_directory_activity()', 'get_member_directory_activity', 'authenticated_self_service',
  array['authenticated']::text[], false, true,
  'Staff-only summary of flight and training activity, with the caller''s existing row visibility and no record content.',
  date '2026-12-03'
);

select private.assert_function_permission_manifest();
