import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { getSupabaseFunctionErrorMessage } from '../../lib/supabaseFunctionErrors';
import { InvoiceAmounts, InvoiceCreditReview, InvoiceReviewDialog, invoiceAction, invoiceMoney, invoicePrimary,
  type InvoiceCreditAmounts, type InvoiceCreditBalance } from './InvoiceReviewControls';
import { FlightObservations } from './FlightObservations';
import { PortalSectionLoader } from '../Layout/PortalSectionLoader';

type ChargeAction = 'create-shared-flight-invoice' | 'preview-shared-flight-credit' | 'apply-shared-flight-credit' | 'refresh-shared-flight-invoice';

interface Share {
  id: string;
  flight_log_id: string;
  amount_cents: number;
  amount_due_cents: number | null;
  xero_invoice_id: string | null;
  xero_invoice_number: string | null;
  xero_invoice_status: string | null;
  credit_review_required: boolean;
  payer: { name: string } | null;
  flight: { start_time: string; observations?: string | null; private_aircraft_registration?: string; aircraft: { registration: string } | null } | null;
}

const flightDate = new Intl.DateTimeFormat('en-AU', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Australia/Sydney' });

export function SharedFlightCharges({ xeroConnected, manualBillingAvailable, postingPaused, creditPaused }: {
  xeroConnected: boolean; manualBillingAvailable: boolean; postingPaused?: boolean; creditPaused?: boolean;
}) {
  const [params] = useSearchParams();
  const flightId = params.get('flight') ?? '';
  const [page, setPage] = useState(0);
  const [shares, setShares] = useState<Share[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [review, setReview] = useState<{ share: Share; kind: 'invoice' | 'credit' }>();
  const [credit, setCredit] = useState<InvoiceCreditBalance>();
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ shareId: string; error?: string; message?: string }>();

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError('');
    const load = async () => {
      try {
        const { data, error } = await supabase.functions.invoke<{ shares: Share[]; hasMore: boolean }>('xero-sync', {
          body: { action: 'list-shared-flight-charges', flightId, page },
        });
        if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'Shared flight charges could not be loaded.'));
        if (!data || !Array.isArray(data.shares)) throw new Error('Shared flight charges could not be loaded.');
        if (!active) return;
        setShares(data.shares);
        setHasMore(data.hasMore);
      } catch (loadError) {
        if (active) setLoadError(loadError instanceof Error ? loadError.message : 'Shared flight charges could not be loaded.');
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => { active = false; };
  }, [page, revision, flightId]);

  function closeReview() {
    setReview(undefined);
    setCredit(undefined);
    setFeedback(undefined);
  }

  async function runAction(share: Share, action: ChargeAction, amounts?: InvoiceCreditAmounts) {
    const previewing = action === 'preview-shared-flight-credit';
    setBusy(share.id);
    setFeedback(undefined);
    if (previewing) setCredit(undefined);
    try {
      const { data, error } = await supabase.functions.invoke('xero-sync', { body: {
        action, shareId: share.id, confirm: !previewing,
        expectedCents: share.amount_cents, ...amounts,
      } });
      if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'The Xero action could not be completed.'));
      if (data?.error) throw new Error(data.error);
      if (previewing) {
        setCredit(data.credit);
      } else {
        closeReview();
        setFeedback({ shareId: share.id, message: action === 'apply-shared-flight-credit'
          ? `Applied ${invoiceMoney(Math.round(data.creditApplied * 100))} in Xero. ${invoiceMoney(data.amountDueCents)} remains due.`
          : action === 'create-shared-flight-invoice' ? `Invoice ${data.invoiceNumber} is linked in Xero.` : 'Invoice status refreshed.' });
      }
    } catch (error) {
      if (amounts) setCredit(undefined);
      setFeedback({ shareId: share.id, error: error instanceof Error ? error.message : 'The Xero action failed.' });
    } finally {
      setBusy(null);
      if (!previewing) setRevision(value => value + 1);
    }
  }

  if (loading && !shares.length) return <PortalSectionLoader compact message="Loading shared flight charges" />;
  if (loadError) return <p role="alert" className="text-sm">{loadError}{' '}
    <button type="button" className="underline" onClick={() => setRevision(value => value + 1)}>Try again</button>
  </p>;

  const groups = new Map<string, Share[]>();
  for (const share of shares) {
    groups.set(share.flight_log_id, [...(groups.get(share.flight_log_id) ?? []), share]);
  }
  const actionClass = invoiceAction;
  return (
    <div className="space-y-4">
      {flightId && <Link className="text-sm font-semibold text-blue-700 underline dark:text-blue-300"
        to="/financial-dashboard?view=shared-flights" onClick={() => setPage(0)}>Show all shared flight charges</Link>}
      <p className="text-sm text-slate-600 dark:text-slate-300">
        Review and approve each payer’s invoice, then review the credit to apply. The two payers share one flight log.
      </p>
      {postingPaused && <p className="text-sm text-amber-800 dark:text-amber-200">New shared flight invoices are paused in Xero settings.</p>}
      {creditPaused && <p className="text-sm text-amber-800 dark:text-amber-200">Prepaid credit allocation is paused in Xero settings.</p>}
      {!manualBillingAvailable && <p className="text-sm text-amber-800 dark:text-amber-200">
        Connect the verified club Xero organisation with invoice and payment permissions to use these controls.
      </p>}
      {!groups.size && <p className="rounded-xl border border-dashed border-slate-300 bg-white p-5 text-center text-sm dark:border-slate-700 dark:bg-slate-900">There are no shared flight charges on this page.</p>}
      {[...groups].map(([flightId, flightShares]) => {
        const flight = flightShares[0]?.flight;
        if (!flight) return null;
        return <section key={flightId} className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:divide-slate-700 dark:border-slate-700 dark:bg-slate-900">
          <h3 className="bg-slate-50 px-4 py-3 text-sm font-semibold dark:bg-slate-800">
            {flight.private_aircraft_registration || flight.aircraft?.registration || 'Flight'} · {flightDate.format(new Date(flight.start_time))}
          </h3>
          {flight.observations?.trim() && <div className="p-4">
            <FlightObservations observations={flight.observations} />
          </div>}
          {flightShares.map(share => {
            const statusNeedsReview = share.credit_review_required || (Boolean(share.xero_invoice_id) &&
              (!['AUTHORISED', 'PAID', 'DRAFT', 'SUBMITTED'].includes(share.xero_invoice_status ?? '') ||
                (share.xero_invoice_status === 'PAID' && share.amount_due_cents !== 0)));
            const invoiceStatus = statusNeedsReview ? 'Needs review in Xero'
              : ['DRAFT', 'SUBMITTED'].includes(share.xero_invoice_status ?? '') ? 'Unapproved in Xero' : share.amount_due_cents === 0
              ? 'Paid in Xero' : share.amount_due_cents == null ? 'Balance unconfirmed' : invoiceMoney(share.amount_due_cents) + ' due';
            return <div key={share.id} className="space-y-2 p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-semibold">{share.payer?.name || 'Member'}</p>
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    {share.xero_invoice_number
                      ? `${share.xero_invoice_number} · ${invoiceStatus}`
                      : 'Awaiting approval'}
                  </p>
                </div>
                <p className="font-semibold tabular-nums">{invoiceMoney(share.amount_cents)}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {!share.xero_invoice_number ? <button type="button" className={actionClass}
                  disabled={loading || busy !== null || !manualBillingAvailable}
                  onClick={() => { setFeedback(undefined); setReview({ share, kind: 'invoice' }); }}>{postingPaused ? 'Recover approved invoice' : 'Review charge'}</button> : <>
                  <button type="button" className={actionClass}
                    disabled={loading || busy !== null || !manualBillingAvailable || creditPaused || statusNeedsReview || share.xero_invoice_status !== 'AUTHORISED' || !share.amount_due_cents}
                    onClick={() => {
                      setReview({ share, kind: 'credit' });
                      void runAction(share, 'preview-shared-flight-credit');
                    }}>Review account credit</button>
                  {share.xero_invoice_id && <a className={actionClass} target="_blank" rel="noreferrer"
                    href={`https://go.xero.com/AccountsReceivable/View.aspx?InvoiceID=${encodeURIComponent(share.xero_invoice_id)}`}>
                    Open in Xero
                  </a>}
                  <button type="button" className={actionClass} disabled={loading || busy !== null || !xeroConnected}
                    onClick={() => void runAction(share, 'refresh-shared-flight-invoice')}>Refresh Xero status</button>
                </>}
              </div>
              {busy === share.id && <p role="status" className="text-sm">Contacting Xero…</p>}
              {share.credit_review_required && <p role="status" className="text-sm text-amber-800 dark:text-amber-200">
                The previous credit attempt needs review in Xero before taking further credit.
              </p>}
              {feedback?.shareId === share.id && <p role={feedback.error ? 'alert' : 'status'} className="text-sm">
                {feedback.error || feedback.message}
              </p>}
            </div>;
          })}
        </section>;
      })}
      {review && <InvoiceReviewDialog title={review.kind === 'invoice' ? 'Review flight invoice' : 'Review account credit'}
        subtitle={[review.share.payer?.name || 'Member', review.share.xero_invoice_number].filter(Boolean).join(' · ')}
        busy={busy !== null} onClose={closeReview}>
        {review.kind === 'invoice'
          ? <InvoiceAmounts rows={[{ label: 'Payer share incl. GST', cents: review.share.amount_cents }]} />
          : credit && <InvoiceCreditReview balance={credit} allowNotes busy={busy !== null || Boolean(creditPaused)}
            onApply={amounts => void runAction(review.share, 'apply-shared-flight-credit', amounts)} />}
        {busy && <p role="status">Checking Xero…</p>}
        {feedback?.error && <p role="alert" className="text-amber-800 dark:text-amber-200">{feedback.error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={invoiceAction} disabled={Boolean(busy)} onClick={closeReview}>Close</button>
          {review.kind === 'invoice' && <button type="button" className={invoicePrimary} disabled={Boolean(busy)}
            onClick={() => void runAction(review.share, 'create-shared-flight-invoice')}>
            {postingPaused ? 'Recover approved invoice' : 'Approve and create Xero invoice'}
          </button>}
          {review.kind === 'credit' && !credit && !busy && <button type="button" className={invoiceAction}
            onClick={() => void runAction(review.share, 'preview-shared-flight-credit')}>Refresh credit</button>}
        </div>
      </InvoiceReviewDialog>}
      {!flightId && (page > 0 || hasMore) && <div className="flex gap-2">
        <button type="button" className={actionClass} disabled={page === 0 || loading || busy !== null}
          onClick={() => setPage(value => value - 1)}>Previous</button>
        <button type="button" className={actionClass} disabled={!hasMore || loading || busy !== null}
          onClick={() => setPage(value => value + 1)}>Next</button>
      </div>}
    </div>
  );
}
