-- Senior instructors can submit non-test reviews and the explicitly approved XC test.
-- Other flight-test templates and signed historical snapshots retain their permissions.
update public.training_courses
set review_configuration = jsonb_set(
  review_configuration, '{allowed_reviewer_roles}',
  coalesce(review_configuration->'allowed_reviewer_roles','[]'::jsonb) || '["senior_instructor"]'::jsonb
), last_updated = now()
where (course_purpose in ('flight_review','proficiency_check')
    or review_configuration->>'review_type' = 'raaus_cross_country_flight_test')
  and not coalesce(review_configuration->'allowed_reviewer_roles','[]'::jsonb) ? 'senior_instructor';

update public.flight_review_records
set template_snapshot = jsonb_set(
  template_snapshot, '{review_configuration,allowed_reviewer_roles}',
  coalesce(template_snapshot->'review_configuration'->'allowed_reviewer_roles','[]'::jsonb)
    || '["senior_instructor"]'::jsonb
)
where status in ('draft','in_progress')
  and (template_snapshot->>'course_purpose' in ('flight_review','proficiency_check')
    or review_type = 'raaus_cross_country_flight_test')
  and not coalesce(template_snapshot->'review_configuration'->'allowed_reviewer_roles','[]'::jsonb) ? 'senior_instructor';
