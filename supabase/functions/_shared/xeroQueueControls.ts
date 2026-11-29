export class XeroQueueControlError extends Error {}
export function assertQueueRetryAllowed(status: string, operationStatus?: string | null) {
  if (!['failed', 'needs_review'].includes(status)) throw new XeroQueueControlError('Only failed or review-required jobs can be retried. Completed, cancelled and running jobs are preserved.');
  if (operationStatus) throw new XeroQueueControlError('This job already has an accounting operation recorded. Reconcile its result with Xero before retrying to avoid a duplicate.');
}

export async function claimPendingXeroQueueItem(client: any, id: string, actorId: string | null) {
  const { data, error } = await client.from('xero_sync_queue').update({
    status: 'processing', processed_by: actorId, updated_at: new Date().toISOString(),
  }).eq('id', id).eq('status', 'pending').select('*').maybeSingle();
  if (error) throw error;
  if (!data) throw new XeroQueueControlError('This job is no longer pending. Refresh the queue; it may already be running or require review.');
  return data;
}
