// Linked standalone reviews retain source training rows for audit and flight links.
// They belong in Reviews, not in lesson cards or lesson counts. Course tests
// with a lesson ID still contribute to their course and remain visible.
export const isLessonRecord = (record: {
  isFlightReview?: boolean | null;
  flightReviewRecordId?: string | null;
  lessonId?: string | null;
}) => !(record.isFlightReview && record.flightReviewRecordId && !record.lessonId);
