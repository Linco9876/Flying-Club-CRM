import { portalMessage } from '../../utils/portalMessage';
import { useFinancialProviders } from '../../context/financialProviderState';
import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock3, Loader2, RefreshCw, RotateCcw } from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../../lib/supabase';
import { getSupabaseFunctionErrorMessage } from '../../lib/supabaseFunctionErrors';

type QueueStatus = 'all' | 'pending' | 'processing' | 'synced' | 'needs_review' | 'failed' | 'cancelled';

interface XeroQueueItem {
  id: string;
  entity_type: string;
  action: string;
  status: Exclude<QueueStatus, 'all'>;
  attempts: number;
  last_error: string | null;
  created_at: string;
  updated_at: string;
  next_attempt_at: string;
  entityLabel?: string | null;
  entityDetail?: string | null;
  recordStatus?: string | null;
}

interface QueueResponse {
  items: XeroQueueItem[];
  counts: Record<string, number>;
}

const recordLabel = (value: string) => value.replaceAll('_', ' ').replace(/^./, letter => letter.toUpperCase());
const actionLabels: Record<string, string> = {
  upsert_contact: 'Save contact',
  create_invoice: 'Create invoice',
  apply_payment: 'Apply payment',
  sync_transaction: 'Sync transaction',
  sync_voucher: 'Record voucher sale',
  sync_voucher_redemption: 'Record voucher redemption',
};

const statusOptions: { value: QueueStatus; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'pending', label: 'Pending' },
  { value: 'processing', label: 'Processing' },
  { value: 'needs_review', label: 'Needs review' },
  { value: 'failed', label: 'Failed' },
  { value: 'synced', label: 'Synced' },
  { value: 'cancelled', label: 'Cancelled' },
];

const statusPillClass = (status: string) => {
  switch (status) {
    case 'synced':
      return 'bg-green-100 text-green-800';
    case 'failed':
      return 'bg-red-100 text-red-800';
    case 'needs_review':
      return 'bg-amber-100 text-amber-800';
    case 'processing':
      return 'bg-blue-100 text-blue-800';
    case 'pending':
      return 'bg-slate-100 text-slate-700';
    default:
      return 'bg-gray-100 text-gray-700';
  }
};

export const XeroSyncQueueCard: React.FC = () => {
  const { capabilities, loading: providersLoading, error: providerError } = useFinancialProviders();
  const canSend = !providersLoading && !providerError && capabilities.billingActionsEnabled === true && capabilities.xero.postingAvailable;
  const canRetryVouchers = !providersLoading && !providerError && capabilities.xero.voucherSyncAvailable === true;
  const canRetryItem = (item: XeroQueueItem) => canSend || (canRetryVouchers &&
    item.entity_type === 'voucher' && ['sync_voucher', 'sync_voucher_redemption'].includes(item.action));
  const [statusFilter, setStatusFilter] = useState<QueueStatus>('all');
  const [loading, setLoading] = useState(false);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [queue, setQueue] = useState<XeroQueueItem[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [loadError, setLoadError] = useState<string | null>(null);

  const busy = processingId !== null || retryingId !== null;

  const loadQueue = useCallback(async (status: QueueStatus) => {
    setLoading(true);
    setLoadError(null);
    try {
      const { data, error } = await supabase.functions.invoke<QueueResponse>('xero-sync', {
        body: { action: 'list-queue', status, limit: 60 },
      });
      if (error) {
        throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to load Xero sync queue'));
      }
      setQueue(data?.items || []);
      setCounts(data?.counts || {});
    } catch (error: unknown) {
      console.error('Failed to load Xero queue:', error);
      const message = error instanceof Error ? error.message : 'Failed to load Xero sync queue';
      setLoadError(message);
      toast.error(message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadQueue(statusFilter);
  }, [loadQueue, statusFilter]);

  const processNext = async () => {
    if (!canSend || busy || !window.confirm('Send the next pending job to Xero? This may create or update accounting records.')) return;
    setProcessingId('next');
    try {
      const { data, error } = await supabase.functions.invoke<{ processed?: boolean; message?: string; result?: {needsReview?: boolean; deferred?: boolean; message?: string} }>('xero-sync', {
        body: { action: 'process-next' },
      });
      if (error) {
        throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to process the next Xero queue item'));
      }
      if (!data?.processed) {
        toast(data?.message || 'No pending Xero sync work');
      } else if (data.result?.needsReview) {
        toast.error(data.result.message || 'This job needs review; it has not completed successfully.');
      } else if (data.result?.deferred) {
        toast(data.result.message || 'Delayed for a later retry; not completed yet.');
      } else {
        toast.success('Processed the next Xero queue item');
      }
      await loadQueue(statusFilter);
    } catch (error: unknown) {
      console.error('Failed to process next Xero queue item:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to process next Xero queue item');
      await loadQueue(statusFilter);
    } finally {
      setProcessingId(null);
    }
  };

  const processItem = async (queueId: string) => {
    if (!canSend || busy || !window.confirm('Send this job to Xero? This may create or update accounting records.')) return;
    setProcessingId(queueId);
    try {
      const { data, error } = await supabase.functions.invoke('xero-sync', {
        body: { action: 'process-item', queueId },
      });
      if (error) {
        throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to process Xero queue item'));
      }
      if (data?.result?.needsReview) toast.error(data.result.message || 'This job needs review; it has not completed successfully.');
      else if (data?.result?.deferred) toast(data.result.message || 'Delayed for a later retry; not completed yet.');
      else toast.success('Xero queue item processed');
      await loadQueue(statusFilter);
    } catch (error: unknown) {
      console.error('Failed to process Xero queue item:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to process Xero queue item');
      await loadQueue(statusFilter);
    } finally {
      setProcessingId(null);
    }
  };

  const retryItem = async (item: XeroQueueItem) => {
    const queueId = item.id;
    if (!canRetryItem(item) || busy || !window.confirm('Have you resolved the issue and checked Xero for an existing result? This returns the job to the queue. Cancelled jobs and uncertain operations cannot be retried here.')) return;
    setRetryingId(queueId);
    try {
      const { error } = await supabase.functions.invoke('xero-sync', {
        body: { action: 'retry-item', queueId, confirm: true },
      });
      if (error) {
        throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to retry Xero queue item'));
      }
      toast.success('Queue item returned to pending');
      await loadQueue(statusFilter);
    } catch (error: unknown) {
      console.error('Failed to retry Xero queue item:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to retry Xero queue item');
    } finally {
      setRetryingId(null);
    }
  };

  return (
    <section aria-label="Queue activity" className="min-w-0 text-sm text-gray-700 dark:text-gray-200">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="min-w-0 flex-1 basis-60 leading-relaxed text-gray-600 dark:text-gray-300">
            Sending a job can create or update records in Xero. Check Xero for an existing result before retrying.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => loadQueue(statusFilter)}
              disabled={loading || busy}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-60"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={processNext}
              disabled={!canSend || busy || loading || Boolean(loadError) || !(counts.pending > 0)}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-gray-900 px-3 py-2 text-sm font-semibold text-white hover:bg-gray-800 disabled:opacity-60"
            >
              {processingId === 'next' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Clock3 className="h-4 w-4" />}
              Send next pending job
            </button>
          </div>
        </div>

        {!canSend && <p role="status" className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">General Xero posting is paused. You can review all jobs and retry eligible jobs for enabled workflows.</p>}
        <div role="group" aria-label="Filter jobs by status" className="mt-4 flex flex-wrap gap-2">
          {statusOptions.map(option => (
            <button
              key={option.value}
              type="button"
              aria-pressed={statusFilter === option.value}
              disabled={loading || busy}
              onClick={() => setStatusFilter(option.value)}
              className={`inline-flex min-h-11 items-center gap-2 rounded-lg border px-3 py-2 font-medium focus-visible:outline-blue-600 disabled:cursor-wait ${statusFilter === option.value
                ? 'border-blue-500 bg-blue-50 text-blue-800 dark:text-blue-200'
                : 'border-gray-200 text-gray-700 hover:bg-gray-50 dark:border-slate-700 dark:text-gray-200 dark:hover:bg-slate-800'}`}
            >
              {option.label}
              {!loadError && counts[option.value] !== undefined && (
                <span className={`rounded-md px-1.5 text-sm font-semibold tabular-nums ${counts[option.value] ? statusPillClass(option.value) : 'text-gray-500 dark:text-gray-400'}`}>
                  {counts[option.value]}
                </span>
              )}
            </button>
          ))}
        </div>
        <div className="mt-4" aria-live="polite" aria-busy={loading}>
          {loadError ? (
            <div className="flex items-start justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-4 text-sm text-red-800">
              <div className="flex min-w-0 items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 flex-none" />
                <div>
                  <p className="font-semibold">Xero sync queue could not be loaded</p>
                  <p className="mt-1">{loadError}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void loadQueue(statusFilter)}
                disabled={loading || busy}
                className="shrink-0 rounded-md border border-red-300 bg-white px-3 py-1.5 font-semibold text-red-800 hover:bg-red-100 disabled:opacity-60"
              >
                Retry
              </button>
            </div>
          ) : loading ? (
            <p role="status" className="flex items-center gap-2 py-6"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Checking the queue…</p>
          ) : queue.length === 0 ? (
            <div className="rounded-lg border border-dashed border-gray-300 bg-gray-50 px-4 py-6 text-sm text-gray-500">
              No Xero sync items match this filter.
            </div>
          ) : (
            <div className="divide-y divide-gray-200 rounded-lg border border-gray-200 dark:divide-slate-700 dark:border-slate-700">
            {queue.map(item => {
              const canProcess = item.status === 'pending';
              const canRetry = item.status === 'failed' || item.status === 'needs_review';
              return (
                <div key={item.id} className="break-words p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 basis-72">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="break-words text-sm font-semibold text-gray-900">
                          {item.entityLabel || recordLabel(item.entity_type)}
                        </p>
                        <span className={`inline-flex rounded-full px-2 py-1 text-xs font-semibold ${statusPillClass(item.status)}`}>
                          {recordLabel(item.status)}
                        </span>
                      </div>
                      <p className="mt-1 text-gray-700 dark:text-gray-200">
                        {actionLabels[item.action] || recordLabel(item.action)}
                        {item.entityLabel && ' · ' + recordLabel(item.entity_type)}
                      </p>
                      {item.entityDetail && (
                        <p className="mt-1 break-words text-sm text-gray-600">{item.entityDetail}</p>
                      )}
                      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-gray-600 dark:text-gray-300">
                        <span>Attempts: {item.attempts}</span>
                        {item.recordStatus ? <span>Record status: {recordLabel(item.recordStatus)}</span> : null}
                        <span>Queued: {new Date(item.created_at).toLocaleString('en-AU')}</span>
                        {item.next_attempt_at && item.status !== 'synced' && item.status !== 'cancelled' && (
                          <span>Next attempt · {new Date(item.next_attempt_at).toLocaleString('en-AU')}</span>
                        )}
                      </div>
                      {item.last_error && (
                        <div className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
                          <AlertTriangle className="mt-0.5 h-4 w-4 flex-none" />
                          <span>{portalMessage(item.last_error, 'Check the record in Xero before retrying. Contact support if the problem continues.')}</span>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {canProcess && (
                        <button
                          type="button"
                          onClick={() => processItem(item.id)}
                          disabled={!canSend || busy}
                          className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                        >
                          {processingId === item.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                          Send to Xero
                        </button>
                      )}
                      {canRetry && (
                        <button
                          type="button"
                          onClick={() => retryItem(item)}
                          disabled={!canRetryItem(item) || busy}
                          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-60"
                        >
                          {retryingId === item.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
                          Retry
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
            </div>
          )}
        </div>
    </section>
  );
};
