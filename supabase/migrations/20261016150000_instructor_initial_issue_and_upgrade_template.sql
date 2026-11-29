-- Keep the stable review_type so existing records and integrations continue to work.
-- Existing review snapshots are intentionally not rewritten.
UPDATE public.training_courses
SET title = 'RAAus Instructor Rating Initial Issue / Upgrade',
    description = 'Assessment for the initial issue or upgrade of a RAAus instructor rating, completed by an authorised RAAus examiner. In Candidate objectives, record whether this is an initial issue or upgrade, the current rating (if any), and the rating sought.',
    version = '2.1',
    tags = ARRAY['RAAus', 'instructor', 'initial issue', 'upgrade', 'flight test'],
    review_configuration = review_configuration || jsonb_build_object(
      'completion_button_label', 'Pass initial issue / upgrade assessment',
      'checklist', (
        SELECT jsonb_agg(
          CASE item->>'key'
            WHEN 'ADM-01' THEN item || jsonb_build_object(
              'title', 'Confirm membership and eligibility for the rating sought',
              'guidance', 'Record initial issue or upgrade, the current rating (if any), and the rating sought in Candidate objectives. Sight membership, qualifications and supporting eligibility evidence for that assessment.')
            WHEN 'ADM-05' THEN item || jsonb_build_object(
              'title', 'Confirm examiner authorisation for the initial issue or upgrade',
              'guidance', 'Confirm the examiner is authorised to conduct the assessment for the rating sought.')
            WHEN 'DBR-04' THEN item || jsonb_build_object(
              'title', 'Complete the applicable assessment logbook entries and authority paperwork',
              'guidance', 'Record the initial issue or upgrade assessment and the rating sought, and complete the applicable logbook entries and RAAus paperwork.')
            ELSE item
          END ORDER BY position
        ) FROM jsonb_array_elements(review_configuration->'checklist') WITH ORDINALITY AS entries(item, position)
      )
    ),
    last_updated = now()
WHERE review_configuration->>'review_type' = 'raaus_instructor_initial_issue';

