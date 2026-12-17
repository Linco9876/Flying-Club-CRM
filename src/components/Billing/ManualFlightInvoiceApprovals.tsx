import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { getSupabaseFunctionErrorMessage } from '../../lib/supabaseFunctionErrors';
import { useFinancialProviders } from '../../context/financialProviderState';

type Review = {
  status: 'issuing' | 'invoiced' | 'correction_required' | 'excluded';
  invoiceNumber?: string;
  invoiceStatus?: string;
  amountDueCents?: number;
  approvedTotalCents?: number;
  creditReviewRequired?: boolean;
  reason?: string;
  lastError?: string;
  deliveryStatus?: 'sending' | 'sent' | 'needs_review';
  deliveryMode?: 'xero_email' | 'stripe_link';
  quote?: { mode: string; rateId: string; hasAdjustments?: boolean };
};
type Flight = {
  id: string; startedAt: string; aircraft: string; payer: string; instructor?: string;
  hours: number; dualHours: number; soloHours: number; hold?: string; review?: Review;
  suggestedRate?: { id: string; name: string } | null;
  deliveryPreference?: 'xero_email' | 'stripe_link';
};
type Preview = {
  options: { id: string; label: string }[];
  topup?: { amount: number; method: string; reference: string; paidOn: string } | null;
  flightDate: string; fingerprint?: string; hold?: string; approvedSplit?: boolean;
  candidates?: { id: string; number: string; totalCents: number; status: string }[];
  quote?: {
    mode: string; rateName: string; contactName: string; hireCents: number; levyCents: number; totalCents: number;
    soloRate: number; dualRate: number; clubFundedCents?: number | null; lines: { levies: { name: string; quantity: number; unitAmount: number }[] };
  };
};
type Credit = { invoiceNumber: string; dueCents: number; availableCents: number; maxCents: number };

const currency = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });
const money = (cents?: number | null) => cents == null ? '—' : currency.format(cents / 100);
const localDate = new Intl.DateTimeFormat('en-AU', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Australia/Melbourne' });
const request = async <T,>(action: string, body: Record<string, unknown> = {}) => {
  const { data, error } = await supabase.functions.invoke('xero-sync', { body: { action, ...body } });
  if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'The invoice action could not be confirmed.'));
  if (data?.error) throw new Error(data.error);
  return data as T;
};
const field = 'w-full rounded-md border border-slate-300 px-3 py-2 dark:border-slate-600 dark:bg-slate-900';
const actionClass = 'rounded-md border border-blue-300 px-3 py-2 text-sm font-medium text-blue-800 disabled:opacity-50 dark:text-blue-200';
const message = (error: unknown) => error instanceof Error ? error.message : 'Try the invoice action again.';

function displayStatus(flight: Flight) {
  const r = flight.review;
  if (r?.status === 'correction_required') return 'Invoice correction required';
  if (r?.status === 'issuing') return 'Approved · check Xero posting';
  if (r?.status === 'excluded') return 'No invoice';
  if (r?.creditReviewRequired) return 'Credit allocation needs review';
  if (r?.status === 'invoiced') return r.amountDueCents === 0 ? 'Paid in Xero' : 'Outstanding in Xero';
  return flight.hold ? 'Needs review' : 'Awaiting invoice approval';
}

export function ManualFlightInvoiceApprovals() {
  const [data, setData] = useState<{ flights: Flight[]; total: number; pageSize: number }>();
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState('');
  const selected = data?.flights.find(flight => flight.id === selectedId);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    request<{ flights: Flight[]; total: number; pageSize: number }>('list-manual-flight-invoices', { page })
      .then(result => { if (active) setData(result); })
      .catch(error => { if (active) setError(message(error)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [page, revision]);

  return <section aria-label="Flight invoice approvals" className="space-y-3 text-sm">
    <p>Flights from 1 December 2026. Review each charge before creating its Xero invoice. The bookkeeper matches PAYG receipts in Xero.</p>
    <div className="flex flex-wrap items-center gap-3">
      <button className={actionClass} disabled={loading} onClick={() => setRevision(v => v + 1)}>Refresh queue</button>
      {data && <span>{data.total} flight logs</span>}
      {loading && <span role="status">Loading flight invoices…</span>}
    </div>
    {error && <p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
    {data && <>
      <div className="max-h-80 overflow-auto">
        <table className="w-full text-left">
          <thead><tr className="border-b border-slate-200"><th className="p-2">Flight</th><th className="p-2">Payer</th><th className="p-2">Invoice status</th><th className="p-2"><span className="sr-only">Action</span></th></tr></thead>
          <tbody>{data.flights.map(flight => <tr key={flight.id} className="border-b border-slate-200 dark:border-slate-700">
            <td className="p-2"><strong>{flight.aircraft}</strong><br />{localDate.format(new Date(flight.startedAt))} · {flight.hours} h</td>
            <td className="p-2">{flight.payer}</td>
            <td className="p-2">{displayStatus(flight)}{flight.review?.invoiceNumber && <><br />{flight.review.invoiceNumber}</>}
              {!flight.review && !flight.hold && flight.suggestedRate && <><br />Proposed rate {flight.suggestedRate.name}</>}
            </td>
            <td className="p-2"><button className={actionClass} aria-pressed={flight.id === selectedId}
              aria-label={`Review ${flight.payer} flight on ${flight.aircraft}`}
              onClick={() => setSelectedId(flight.id === selectedId ? '' : flight.id)}>Review</button></td>
          </tr>)}</tbody>
        </table>
      </div>
      {!data.total && <p>No flight logs in the rollout period.</p>}
      {data.total > data.pageSize && <nav aria-label="Flight invoice pages" className="flex items-center gap-3">
        <button className={actionClass} disabled={loading || page === 0} onClick={() => { setSelectedId(''); setPage(v => v - 1); }}>Previous</button>
        <span>Page {page + 1} of {Math.ceil(data.total / data.pageSize)}</span>
        <button className={actionClass} disabled={loading || (page + 1) * data.pageSize >= data.total}
          onClick={() => { setSelectedId(''); setPage(v => v + 1); }}>Next</button>
      </nav>}
    </>}
    {selected && <FlightApproval key={selected.id} flight={selected} onChanged={() => setRevision(v => v + 1)} />}
  </section>;
}

function FlightApproval({ flight, onChanged }: { flight: Flight; onChanged: () => void }) {
  const { capabilities } = useFinancialProviders(false);
  const stripeAvailable = capabilities.stripe.connected && capabilities.stripe.mode === 'live';
  const sendStripe = flight.deliveryPreference === 'stripe_link' && stripeAvailable;
  const [preview, setPreview] = useState<Preview>();
  const [rate, setRate] = useState(flight.review?.quote?.rateId ?? '');
  const [override, setOverride] = useState('');
  const [reason, setReason] = useState('');
  const [checkedExisting, setCheckedExisting] = useState(false);
  const [existingInvoice, setExistingInvoice] = useState('');
  const [correctionDocument, setCorrectionDocument] = useState('');
  const [credit, setCredit] = useState<Credit>();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const status = flight.review?.status;
  const editable = !status || status === 'excluded' || status === 'correction_required';
  const ready = Boolean(preview?.quote && preview.fingerprint);
  const resetPreview = () => {
    setPreview(value => value && { options: value.options, flightDate: value.flightDate, hold: value.hold, approvedSplit: value.approvedSplit });
    setCheckedExisting(false);
    setExistingInvoice('');
  };

  useEffect(() => {
    let active = true;
    request<Preview>('preview-manual-flight-invoice', { flightId: flight.id })
      .then(result => {
        if (!active) return;
        setPreview(result);
        const proposedId = flight.suggestedRate?.id;
        if (!flight.review?.quote && !result.hold && proposedId && result.options.some(option => option.id === proposedId)) {
          setRate(current => current || proposedId);
        }
      })
      .catch(error => { if (active) setError(message(error)); });
    return () => { active = false; };
  }, [flight.id, flight.review?.quote?.rateId, flight.suggestedRate?.id]);

  const run = async (operation: () => Promise<void>) => {
    setBusy(true);
    setError('');
    setFeedback('');
    try { await operation(); } catch (error) { setError(message(error)); } finally { setBusy(false); }
  };
  const amountFields = () => {
    if (override.trim() && !/^\d+(\.\d{1,2})?$/.test(override.trim())) throw new Error('Enter the hire amount as dollars and cents.');
    return { flightId: flight.id, rateId: rate, reviewedHireCents: override.trim() ? Math.round(Number(override) * 100) : undefined, reason };
  };
  const change = (action: string, payload: Record<string, unknown>, success: string) => void run(async () => {
    try {
      await request(action, { flightId: flight.id, confirm: true, ...payload });
    } finally {
      // A lost response may still have saved the approval or the Xero review state.
      onChanged();
    }
    setCredit(undefined);
    resetPreview();
    setFeedback(success);
  });

  return <div className="space-y-3 rounded-lg border border-slate-300 p-4 dark:border-slate-600">
    <h4 className="font-semibold">{flight.payer} · {flight.aircraft} · {localDate.format(new Date(flight.startedAt))}</h4>
    <p>{flight.hours} h total · {flight.dualHours ?? 0} dual · {flight.soloHours ?? 0} solo{flight.instructor && ` · ${flight.instructor}`}</p>
    {(preview?.hold || flight.hold) && <p>{preview?.hold || flight.hold}</p>}
    {flight.review?.lastError && <p className="text-amber-800 dark:text-amber-200">{flight.review.lastError}</p>}
    {flight.review?.invoiceNumber && <p>Xero {flight.review.invoiceNumber} · Approved {money(flight.review.approvedTotalCents)} · Due {money(flight.review.amountDueCents)}</p>}
    {status === 'excluded' && <p>{flight.review?.reason}</p>}
    {status === 'issuing' && <button className={actionClass} disabled={busy} onClick={() => change('retry-manual-flight-invoice', {}, 'Checked the approved invoice in Xero.')}>Recover approved invoice</button>}
    {flight.review?.invoiceNumber && <div className="flex flex-wrap gap-2">
      <button className={actionClass} disabled={busy} onClick={() => change('refresh-manual-flight-invoice', {}, 'Xero status refreshed.')}>Refresh from Xero</button>
      {status === 'invoiced' && flight.review.quote?.mode === 'prepaid' && !flight.review.quote.hasAdjustments && !flight.review.creditReviewRequired && (flight.review.amountDueCents ?? 0) > 0 &&
        <button className={actionClass} disabled={busy} onClick={() => void run(async () =>
          setCredit(await request<Credit>('preview-manual-flight-credit', { flightId: flight.id })))}>Check prepaid credit</button>}
    </div>}
    {status === 'invoiced' && flight.review?.quote?.mode === 'payg' && (flight.review.amountDueCents ?? 0) > 0 && (
      flight.review.deliveryStatus === 'sent' ? <p>{flight.review.deliveryMode === 'stripe_link' ? 'Stripe payment link emailed.' : 'Xero invoice emailed.'}</p>
        : flight.review.deliveryStatus ? <p>Check the previous email attempt before sending again.</p>
          : <div className="flex flex-wrap gap-2">
            {sendStripe && <button className={actionClass} disabled={busy}
              onClick={() => change('deliver-manual-flight-invoice', { mode: 'stripe_link' }, 'Stripe payment link emailed.')}>Email Stripe payment link</button>}
            <button className={actionClass} disabled={busy}
              onClick={() => change('deliver-manual-flight-invoice', { mode: 'xero_email' }, 'Xero invoice emailed.')}>Email Xero invoice</button>
          </div>
    )}
    {credit && status === 'invoiced' && <div className="space-y-2">
      <p>Due {money(credit.dueCents)} · Verified credit {money(credit.availableCents)} · After allocation {money(credit.dueCents - credit.maxCents)}</p>
      {credit.maxCents > 0 ? <button className={actionClass} disabled={busy} onClick={() => change('apply-manual-flight-credit',
        { expectedDueCents: credit.dueCents, amountCents: credit.maxCents }, 'Prepaid allocation verified in Xero.')}>Apply {money(credit.maxCents)} credit</button>
        : <p>Awaiting enough verified credit to cover the prepaid amount.</p>}
    </div>}
    {(editable || flight.review?.creditReviewRequired) && <div className="grid gap-3 sm:grid-cols-2">
      {editable && !(preview?.hold || flight.hold) && <>
        <label>Flight rate<select value={rate} className={field} disabled={busy || !preview} onChange={e => { setRate(e.target.value); resetPreview(); }}>
          <option value="">Select the rate agreed for the flight</option>
          {preview?.options.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
        </select></label>
        {!preview?.approvedSplit && <label>Reviewed hire amount incl. GST<input value={override} inputMode="decimal" placeholder="Optional unless no historical rate is saved"
          disabled={busy} className={field} onChange={e => { setOverride(e.target.value); resetPreview(); }} /></label>}
      </>}
      <label className="sm:col-span-2">Review reason or source<input value={reason} disabled={busy} className={field} maxLength={500}
        onChange={e => { setReason(e.target.value); resetPreview(); }} /></label>
    </div>}
    <div className="flex flex-wrap gap-2">
      {editable && !(preview?.hold || flight.hold) && <button className={actionClass} disabled={busy || !rate} onClick={() => void run(async () => {
        setPreview(await request<Preview>('preview-manual-flight-invoice', amountFields()));
        setCheckedExisting(false);
      })}>Preview charge</button>}
      {editable && !flight.review?.invoiceNumber && <button className={actionClass} disabled={busy || reason.trim().length < 5}
        onClick={() => change('exclude-manual-flight-invoice', { reason }, 'Recorded as no invoice.')}>Mark no invoice</button>}
      {flight.review?.creditReviewRequired && <button className={actionClass} disabled={busy || reason.trim().length < 5}
        onClick={() => change('confirm-manual-flight-credit-review', { reason }, 'Recorded the Xero reconciliation.')}>Confirm reviewed in Xero</button>}
    </div>
    {ready && preview?.quote && <div className="space-y-2">
      <p><strong>{preview.quote.rateName}</strong> · {preview.flightDate} · Xero contact {preview.quote.contactName}</p>
      {preview.topup && <p>Top-up reported · {money(Math.round(preview.topup.amount * 100))} · {preview.topup.method} · {preview.topup.paidOn}<br />{preview.topup.reference}</p>}
      {preview.approvedSplit ? <p>Approved member portion · Club-funded {money(preview.quote.clubFundedCents)}</p>
        : <p>Solo {currency.format(preview.quote.soloRate)} · Dual {currency.format(preview.quote.dualRate)}</p>}
      <p>Aircraft hire {money(preview.quote.hireCents)}{preview.quote.lines.levies.map(levy =>
        ` · ${levy.name} ${currency.format(levy.quantity * levy.unitAmount)}`)} · <strong>{money(preview.quote.totalCents)} incl. GST</strong></p>
      {status === 'correction_required' && flight.review?.invoiceNumber ? <>
        <p>Difference to the approved invoice <strong>{money(preview.quote.totalCents - (flight.review.approvedTotalCents ?? 0))}</strong></p>
        <label>Bookkeeper’s Xero adjustment ID, if issued separately<input value={correctionDocument} className={field}
          onChange={e => setCorrectionDocument(e.target.value)} /></label>
        <button className={actionClass} disabled={busy || !reason.trim()}
          onClick={() => change('resolve-manual-flight-invoice-correction', { ...amountFields(), fingerprint: preview.fingerprint, adjustmentId: correctionDocument },
            'Verified the correction in Xero.')}>Confirm Xero correction</button>
      </> : <>
        {Boolean(preview.candidates?.length) && <label>Invoices already in Xero on this date
          <select className={field} value={existingInvoice} onChange={e => { setExistingInvoice(e.target.value); setCheckedExisting(false); }}>
            <option value="">Create a new invoice</option>
            {preview.candidates?.map(invoice => <option key={invoice.id} value={invoice.id}
              disabled={invoice.totalCents !== preview.quote?.totalCents || !['AUTHORISED','PAID'].includes(invoice.status)}>
              {invoice.number} · {money(invoice.totalCents)} · {invoice.status}
            </option>)}
          </select>
        </label>}
        <label className="flex items-start gap-2"><input className="mt-1" type="checkbox" checked={checkedExisting}
          onChange={e => setCheckedExisting(e.target.checked)} />I checked the rate, payer and any existing Xero invoice or receipt for this flight.</label>
        <button className={actionClass} disabled={busy || !checkedExisting} onClick={() => change('approve-manual-flight-invoice',
          { ...amountFields(), fingerprint: preview.fingerprint, checkedExisting, existingInvoiceId: existingInvoice }, 'Approved and verified the invoice in Xero.')}>
          {existingInvoice ? 'Approve and link existing invoice' : 'Approve and create Xero invoice'}
        </button>
      </>}
    </div>}
    {busy && <p role="status">Checking invoice details…</p>}
    {error && <p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
    {feedback && <p role="status">{feedback}</p>}
  </div>;
}
