import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ExternalLink, RefreshCw } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { getSupabaseFunctionErrorMessage } from '../../lib/supabaseFunctionErrors';
import { xeroAccountingReviewLink } from '../../utils/settingsDeepLink';
import { InvoiceAmounts, InvoiceCreditReview, invoiceAction, invoicePrimary, type InvoiceCreditAmounts } from './InvoiceReviewControls';
import { PortalSectionLoader } from '../Layout/PortalSectionLoader';

type Session = {
  id: string;
  flight_type_id?: string | null;
  start_time: string;
  duration_hours: number;
  calculated_cost: number;
  billing_unit_amount: number;
  billing_pricing_mode: 'fixed' | 'flight_type_hourly';
  updated_at: string;
  description_text: string | null;
  payment_status: 'pending' | 'paid';
  xero_invoice_id: string | null;
  xero_invoice_number: string | null;
  xero_invoice_status: string | null;
  xero_amount_due_cents?: number | null;
  xero_sync_status?: string | null;
  xero_sync_error: string | null;
  approved: string | null;
  student: { name: string } | null;
  instructor: { name: string } | null;
  flight_types: { name: string } | null;
};

type InvoiceBalance = { status: string; amountDue: number | null; credit?: { prepaidCents: number; noteCents: number }; appliedCents?: number };
type Queue = { sessions: Session[]; hasMore: boolean };

const amount = (value: number) => new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' }).format(value);
const sessionDate = new Intl.DateTimeFormat('en-AU', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Australia/Melbourne' });
const button = invoiceAction;
const primary = invoicePrimary;

async function request<T>(action: string, body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke('xero-sync', { body: { action, ...body } });
  if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'Could not confirm the request with Xero.'));
  if (data?.error) throw new Error(data.error);
  return data as T;
}

export function GroundSessionInvoiceApprovals() {
  const [params] = useSearchParams();
  const sessionId = params.get('session') ?? '';
  return <GroundInvoiceQueue key={sessionId} sessionId={sessionId} />;
}

function GroundInvoiceQueue({ sessionId }: { sessionId: string }) {
  const [view, setView] = useState<'review' | 'issued'>(sessionId ? 'issued' : 'review');
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [queue, setQueue] = useState<Queue | null>(null);
  const [listError, setListError] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [actionError, setActionError] = useState('');
  const [expanded, setExpanded] = useState<string | null>(sessionId || null);
  const [confirmed, setConfirmed] = useState(false);
  const [balance, setBalance] = useState<InvoiceBalance | null>(null);

  useEffect(() => {
    let active = true;
    setListError('');
    request<Queue>('list-ground-session-invoices', { page, view, ...(sessionId && { sessionId }) })
      .then(result => { if (active) setQueue(result); })
      .catch(error => { if (active) setListError(error.message); });
    return () => { active = false; };
  }, [page, revision, sessionId, view]);

  function selectView(nextView: typeof view, nextPage = 0) {
    setQueue(null);
    setExpanded(null);
    setBalance(null);
    setConfirmed(false);
    setFeedback('');
    setActionError('');
    setView(nextView);
    setPage(nextPage);
  }

  function open(session: Session) {
    setExpanded(expanded === session.id ? null : session.id);
    setConfirmed(false);
    setBalance(null);
    setActionError('');
  }

  async function act(action: 'approve' | 'refresh' | 'apply', session: Session, amounts?: InvoiceCreditAmounts) {
    setBusy(true);
    setActionError('');
    setFeedback('');
    try {
      const groundSessionLogId = session.id;
      if (action === 'approve') {
        const invoice = await request<{ invoiceNumber: string }>('approve-ground-session-invoice', {
          groundSessionLogId, confirm: true, amount: Number(session.calculated_cost), revision: session.updated_at,
        });
        selectView('issued');
        setExpanded(session.id);
        setFeedback(`Xero invoice ${invoice.invoiceNumber} approved.`);
        setRevision(current => current + 1);
      } else {
        const result = action === 'refresh'
          ? await request<InvoiceBalance>('refresh-ground-session-invoice', { groundSessionLogId })
          : await request<InvoiceBalance>('apply-ground-session-credit', { groundSessionLogId, confirm: true, ...amounts });
        setBalance(result);
        if (action === 'apply') setFeedback(`Applied ${amount((result.appliedCents ?? 0) / 100)} in Xero. ${amount(result.amountDue ?? 0)} remains due.`);
        setRevision(current => current + 1);
      }
    } catch (error) {
      setBalance(null);
      setConfirmed(false);
      setActionError(error instanceof Error ? error.message : 'Could not confirm the request with Xero.');
      setRevision(current => current + 1);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 text-slate-900 dark:text-slate-100">
      <p className="text-sm text-slate-600 dark:text-slate-300">Review the saved rate and charge before approving a Xero invoice. Apply verified account credit or match the payment in Xero after approval.</p>
      {sessionId ? <Link to="/financial-dashboard?view=ground-invoices" className={button}>Show all ground invoices</Link> : <div className="flex flex-wrap gap-2" aria-label="Ground invoice status">
        <button type="button" className={button} aria-pressed={view === 'review'} disabled={busy || view === 'review'} onClick={() => selectView('review')}>Awaiting approval</button>
        <button type="button" className={button} aria-pressed={view === 'issued'} disabled={busy || view === 'issued'} onClick={() => selectView('issued')}>Issued invoices</button>
      </div>}
      {feedback && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100">{feedback}</p>}
      {listError && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100">
          {listError}
          <button type="button" className={button} onClick={() => setRevision(current => current + 1)}>Retry</button>
        </div>
      )}
      {!queue && !listError && <PortalSectionLoader message="Loading ground invoices" />}
      {queue && !queue.sessions.length && !listError && (
        <p className="rounded-lg border border-dashed border-slate-300 p-4 text-sm text-slate-600 dark:border-slate-600 dark:text-slate-300">
          {view === 'review' ? 'No ground sessions are waiting for invoice approval.' : 'No ground-session invoices have been issued.'}
        </p>
      )}

      {queue?.sessions.map(session => {
        const active = session.id === expanded;
        const charge = Number(session.calculated_cost);
        const invoiceStatus = balance && active ? balance.status : session.xero_invoice_status;
        const due = active && balance ? balance.amountDue
          : session.xero_amount_due_cents == null ? null : session.xero_amount_due_cents / 100;
        const needsReview = session.xero_sync_status === 'needs_review' ||
          Boolean(invoiceStatus && !['AUTHORISED', 'PAID'].includes(invoiceStatus)) ||
          (invoiceStatus === 'PAID' && due !== null && due > 0);
        const paid = !needsReview && (due === 0 || (due === null && session.payment_status === 'paid' && ['AUTHORISED', 'PAID'].includes(invoiceStatus ?? '')));
        const invoiceLabel = needsReview ? 'Needs attention in Xero' : paid ? 'Paid in Xero' : due === null ? 'Balance unconfirmed' : `${amount(due)} due in Xero`;
        const invoiceError = (active && actionError) || session.xero_sync_error;
        return (
          <article key={session.id} className="rounded-xl border border-slate-200 dark:border-slate-700">
            <div className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="min-w-0">
                <h3 className="font-semibold">{session.student?.name || 'Member'} · {session.description_text || 'Ground session'}</h3>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                  {sessionDate.format(new Date(session.start_time))} · {Number(session.duration_hours)} h
                  {session.instructor?.name && ` · ${session.instructor.name}`}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {session.xero_invoice_number && <span className="text-sm font-semibold">{session.xero_invoice_number} · {invoiceLabel}</span>}
                <span className="font-semibold tabular-nums">{amount(charge)}</span>
                <button type="button" className={button} onClick={() => open(session)} disabled={busy} aria-expanded={active}
                  aria-controls={`ground-invoice-${session.id}`}>{active ? 'Close details' : session.xero_invoice_id ? 'View invoice' : 'Review charge'}</button>
              </div>
            </div>
            {active && (
              <div id={`ground-invoice-${session.id}`} className="space-y-3 border-t border-slate-200 p-4 text-sm dark:border-slate-700">
                <p className="font-semibold">
                  {session.flight_types?.name || 'Saved rate'} · {session.billing_pricing_mode === 'fixed'
                    ? 'Fixed charge' : `${amount(Number(session.billing_unit_amount))}/h`}
                </p>
                {invoiceError && (
                  <div role="alert" className="rounded-lg bg-amber-50 p-3 text-amber-950 dark:bg-amber-950 dark:text-amber-100">
                    {invoiceError}
                    {invoiceError.includes('Accounting review required') && (
                      <Link className="ml-2 font-semibold underline"
                        to={xeroAccountingReviewLink('ground', session.flight_type_id)}>
                        Review ground-session mapping
                      </Link>
                    )}
                  </div>
                )}
                {session.xero_invoice_id ? (
                  <>
                    <p>
                      {session.xero_invoice_number} · {invoiceLabel}
                    </p>
                    {balance?.credit && balance.amountDue != null && balance.amountDue > 0 &&
                      <InvoiceCreditReview key={`${session.id}-${balance.amountDue}`}
                        balance={{ dueCents: Math.round(balance.amountDue * 100), ...balance.credit }}
                        allowNotes busy={busy}
                        onApply={credit => void act('apply', session, credit)} />}
                    {invoiceStatus === 'AUTHORISED' && !paid &&
                      <p>For bank transfer or EFTPOS, match the actual payment to this invoice in Xero.</p>}
                    <div className="flex flex-wrap gap-2">
                      <a className={button} target="_blank" rel="noreferrer" href={`https://go.xero.com/AccountsReceivable/View.aspx?InvoiceID=${encodeURIComponent(session.xero_invoice_id)}`}>
                        Open in Xero <ExternalLink size={14} aria-hidden="true" />
                      </a>
                      <button type="button" className={button} disabled={busy} onClick={() => void act('refresh', session)}>
                        <RefreshCw size={14} aria-hidden="true" /> {busy ? 'Checking Xero…' : invoiceStatus === 'AUTHORISED' && !paid && !balance?.credit ? 'Review account credit' : 'Refresh Xero status'}
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <InvoiceAmounts rows={[{ label: 'Charge incl. GST', cents: Math.round(charge * 100) }]} />
                    <label className="flex items-start gap-2">
                      <input type="checkbox" className="mt-0.5 h-4 w-4" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} />
                      <span>I checked the member, rate and amount.</span>
                    </label>
                    <button type="button" className={primary} disabled={!confirmed || busy} onClick={() => void act('approve', session)}>
                      {busy ? 'Checking Xero…' : session.approved ? 'Recover approved invoice' : 'Approve and create Xero invoice'}
                    </button>
                  </>
                )}
              </div>
            )}
          </article>
        );
      })}
      {(page > 0 || queue?.hasMore) && <div className="flex flex-wrap gap-2">
        <button type="button" className={button} disabled={!page || busy} onClick={() => selectView(view, page - 1)}>Previous</button>
        <button type="button" className={button} disabled={!queue?.hasMore || busy} onClick={() => selectView(view, page + 1)}>Next</button>
      </div>}
    </div>
  );
}
