export const allowsUnassessedFlightReviewItems = (reviewType: string) =>
  reviewType === 'raaus_instructor_initial_issue';

export const requiredReviewItemAllowsCompletion = (reviewType: string, result: string) =>
  result === 'satisfactory'
  || (allowsUnassessedFlightReviewItems(reviewType) && result === 'not_assessed');
