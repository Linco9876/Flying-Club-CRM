-- Restore missing policies for the private review evidence bucket.
-- Paths are candidate UUID / review UUID / filename; verify the pair.

DROP POLICY IF EXISTS "Candidates and staff can read review evidence files" ON storage.objects;
CREATE POLICY "Candidates and staff can read review evidence files"
ON storage.objects FOR SELECT TO authenticated
USING (
  bucket_id = 'flight-review-evidence'
  AND EXISTS (
    SELECT 1 FROM public.flight_review_records review
    WHERE review.id::text = (storage.foldername(name))[2]
      AND review.candidate_id::text = (storage.foldername(name))[1]
      AND (
        (private.can_manage_flight_reviews() AND coalesce(auth.jwt()->>'aal', 'aal1') = 'aal2')
        OR (review.candidate_id = (SELECT auth.uid()) AND public.staff_session_has_required_assurance())
      )
  )
);

DROP POLICY IF EXISTS "Candidates and staff can upload review evidence files" ON storage.objects;
CREATE POLICY "Candidates and staff can upload review evidence files"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'flight-review-evidence'
  AND EXISTS (
    SELECT 1 FROM public.flight_review_records review
    WHERE review.id::text = (storage.foldername(name))[2]
      AND review.candidate_id::text = (storage.foldername(name))[1]
      AND (
        (private.can_manage_flight_reviews() AND coalesce(auth.jwt()->>'aal', 'aal1') = 'aal2')
        OR (review.candidate_id = (SELECT auth.uid()) AND public.staff_session_has_required_assurance())
      )
  )
);

DROP POLICY IF EXISTS "Upload owners and staff can update review evidence files" ON storage.objects;
CREATE POLICY "Upload owners and staff can update review evidence files"
ON storage.objects FOR UPDATE TO authenticated
USING (
  bucket_id = 'flight-review-evidence'
  AND EXISTS (
    SELECT 1 FROM public.flight_review_records review
    WHERE review.id::text = (storage.foldername(name))[2]
      AND review.candidate_id::text = (storage.foldername(name))[1]
      AND (
        (private.can_manage_flight_reviews() AND coalesce(auth.jwt()->>'aal', 'aal1') = 'aal2')
        OR (review.candidate_id = (SELECT auth.uid()) AND public.staff_session_has_required_assurance() AND owner_id = (SELECT auth.uid())::text)
      )
  )
)
WITH CHECK (
  bucket_id = 'flight-review-evidence'
  AND EXISTS (
    SELECT 1 FROM public.flight_review_records review
    WHERE review.id::text = (storage.foldername(name))[2]
      AND review.candidate_id::text = (storage.foldername(name))[1]
      AND (
        (private.can_manage_flight_reviews() AND coalesce(auth.jwt()->>'aal', 'aal1') = 'aal2')
        OR (review.candidate_id = (SELECT auth.uid()) AND public.staff_session_has_required_assurance() AND owner_id = (SELECT auth.uid())::text)
      )
  )
);

DROP POLICY IF EXISTS "Upload owners and staff can delete review evidence files" ON storage.objects;
CREATE POLICY "Upload owners and staff can delete review evidence files"
ON storage.objects FOR DELETE TO authenticated
USING (
  bucket_id = 'flight-review-evidence'
  AND EXISTS (
    SELECT 1 FROM public.flight_review_records review
    WHERE review.id::text = (storage.foldername(name))[2]
      AND review.candidate_id::text = (storage.foldername(name))[1]
      AND (
        (private.can_manage_flight_reviews() AND coalesce(auth.jwt()->>'aal', 'aal1') = 'aal2')
        OR (review.candidate_id = (SELECT auth.uid()) AND public.staff_session_has_required_assurance() AND owner_id = (SELECT auth.uid())::text)
      )
  )
);

