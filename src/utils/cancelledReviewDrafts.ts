/** A replacement form may reuse a draft, so cancellation of an older form alone is insufficient. */
export function cancelledReviewDraftIds(reviews: { source_training_record_id: string | null; status: string }[]) {
  const cancelled = new Set<string>();
  const retained = new Set<string>();
  for (const review of reviews) {
    if (!review.source_training_record_id) continue;
    (review.status === 'cancelled' ? cancelled : retained).add(review.source_training_record_id);
  }
  for (const id of retained) cancelled.delete(id);
  return cancelled;
}
