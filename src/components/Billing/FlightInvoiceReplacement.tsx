import { useEffect, useState } from 'react';
import { XeroInvoiceContactPicker, type XeroInvoiceContact } from './XeroInvoiceContactPicker';

export type ReplacementStage = {
  stage: 'voiding' | 'voided' | 'issuing';
  invoiceNumber: string;
  reason: string;
  contactName?: string;
  totalCents?: number;
};

type ReplacementPreview = {
  accounting?: { accountCode: string; taxType: string };
  fingerprint: string;
  quote: {
    contactName: string;
    flightDate: string;
    rateName: string;
    hireCents: number;
    levyCents: number;
    scholarshipCents?: number;
    totalCents: number;
  };
};
type Request = <T>(action: string, body: Record<string, unknown>) => Promise<T>;
type Change = (action: string, body: Record<string, unknown>, success: string) => void;

const field = 'w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-600 dark:bg-slate-900';
const button = 'inline-flex min-h-10 items-center rounded-lg border border-slate-300 px-3 py-2 font-semibold text-slate-800 focus-visible:ring-2 focus-visible:ring-blue-600 disabled:opacity-50 dark:border-slate-600 dark:text-slate-100';
const primary = 'inline-flex min-h-10 items-center rounded-lg bg-blue-700 px-4 py-2 font-semibold text-white focus-visible:ring-2 focus-visible:ring-blue-600 disabled:opacity-50';
const danger = 'inline-flex min-h-10 items-center rounded-lg border border-red-300 px-3 py-2 font-semibold text-red-800 focus-visible:ring-2 focus-visible:ring-red-600 disabled:opacity-50 dark:border-red-800 dark:text-red-200';
const money = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });

function amountInCents(value: string) {
  const text = value.trim();
  const cents = Math.round(Number(text) * 100);
  return /^\d+(\.\d{1,2})?$/.test(text) && Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

export function VoidFlightInvoice({ invoiceId, invoiceNumber, busy, change, mode, onChangeMode }: {
  mode: 'contact' | 'void' | null;
  onChangeMode: (mode: 'contact' | 'void' | null) => void;
  invoiceId: string;
  invoiceNumber: string;
  busy: boolean;
  change: Change;
}) {
  const [reason, setReason] = useState('');
  if (!mode) return <div className="flex flex-wrap items-center gap-2">
    <button type="button" className={button} disabled={busy} onClick={() => onChangeMode('contact')}>Change Xero contact</button>
    <button type="button" className={danger} disabled={busy} onClick={() => onChangeMode('void')}>Void invoice</button>
  </div>;
  return (
    <section aria-label="Confirm void invoice" className="space-y-3 rounded-lg border border-red-200 bg-red-50 p-4 dark:border-red-900 dark:bg-red-950/40">
      <p className="font-semibold">Void {invoiceNumber} in Xero?</p>
      {mode === 'contact' && <p>Changing the Xero contact requires a replacement invoice.</p>}
      <p>Xero will cancel the unpaid invoice. You can review the replacement charge and payer after the void is confirmed.</p>
      <label className="block space-y-1">
        <span className="font-medium">Reason for voiding</span>
        <input className={field} value={reason} onChange={event => setReason(event.target.value)} maxLength={500} disabled={busy} />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} disabled={busy} onClick={() => onChangeMode(null)}>Cancel</button>
        <button type="button" className={danger} disabled={busy || reason.trim().length < 5}
          onClick={() => change('void-manual-flight-invoice', { invoiceId, reason }, `Voided ${invoiceNumber} in Xero.`)}>
          Confirm void invoice
        </button>
      </div>
    </section>
  );
}

export function FlightInvoiceReplacement({ flightId, invoiceId, replacement, busy, postingPaused, request, change }: {
  flightId: string;
  invoiceId: string;
  replacement: ReplacementStage;
  busy: boolean;
  postingPaused: boolean;
  request: Request;
  change: Change;
}) {
  const [rates, setRates] = useState<{ id: string; label: string }[]>([]);
  const [originalTotalCents, setOriginalTotalCents] = useState<number | null>(null);
  const [keepApprovedCharge, setKeepApprovedCharge] = useState(true);
  const [rateId, setRateId] = useState('');
  const [hire, setHire] = useState('');
  const [reason, setReason] = useState(replacement.reason);
  const [contact, setContact] = useState<XeroInvoiceContact>();
  const [preview, setPreview] = useState<ReplacementPreview>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const ready = replacement.stage === 'voided';

  useEffect(() => {
    if (!ready) return;
    let active = true;
    request<{ options: typeof rates; originalTotalCents: number | null }>('preview-flight-replacement', { flightId })
      .then(result => {
        if (!active) return;
        setRates(result.options);
        setOriginalTotalCents(result.originalTotalCents ?? null);
        setKeepApprovedCharge(result.originalTotalCents != null);
      })
      .catch(error => { if (active) setError(error.message); });
    return () => { active = false; };
  }, [flightId, ready, request]);

  const run = async (work: () => Promise<void>) => {
    setLoading(true);
    setError('');
    try {
      await work();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not complete the Xero request.');
    } finally {
      setLoading(false);
    }
  };

  const keepCharge = originalTotalCents !== null && keepApprovedCharge;
  const reviewedHireCents = amountInCents(hire);
  const fields = keepCharge
    ? { contactId: contact?.contactId, keepApprovedCharge: true }
    : { contactId: contact?.contactId, rateId, reviewedHireCents, reason };
  if (replacement.stage === 'voiding') return (
    <section aria-label="Check invoice void" className="space-y-3">
      <p>Confirm the status of {replacement.invoiceNumber} in Xero before preparing the replacement.</p>
      <button type="button" className={button} disabled={busy} onClick={() =>
        change('void-manual-flight-invoice', { invoiceId, reason: replacement.reason }, `Voided ${replacement.invoiceNumber} in Xero.`)}>
        Check void in Xero
      </button>
    </section>
  );

  if (replacement.stage === 'issuing') return (
    <section aria-label="Recover replacement invoice" className="space-y-3">
      <p>Approved replacement for {replacement.invoiceNumber} · {replacement.contactName} · {money.format((replacement.totalCents ?? 0) / 100)}</p>
      <button type="button" className={button} disabled={busy} onClick={() =>
        change('recover-flight-replacement', {}, 'Verified the replacement invoice in Xero.')}>
        Recover replacement invoice
      </button>
    </section>
  );

  return (
    <section aria-label="Review replacement invoice" className="space-y-4">
      <p><strong>{replacement.invoiceNumber} is voided in Xero.</strong> Choose the contact and review the replacement charge.</p>
      <XeroInvoiceContactPicker request={request} contact={contact} disabled={busy || loading}
        onSelect={next => { setContact(next); setPreview(undefined); }} />
      {originalTotalCents !== null && <label className="flex items-center gap-2">
        <input type="checkbox" checked={keepApprovedCharge} disabled={busy || loading}
          onChange={event => { setKeepApprovedCharge(event.target.checked); setPreview(undefined); }} />
        Keep the approved charge of {money.format(originalTotalCents / 100)}
      </label>}
      {!keepCharge && <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1">
          <span className="font-medium">Flight rate</span>
          <select className={field} value={rateId} disabled={busy || loading}
            onChange={event => { setRateId(event.target.value); setPreview(undefined); }}>
            <option value="">Choose the correct flight rate</option>
            {rates.map(rate => <option key={rate.id} value={rate.id}>{rate.label}</option>)}
          </select>
        </label>
        <label className="space-y-1">
          <span className="font-medium">Corrected hire incl. GST</span>
          <input className={field} value={hire} inputMode="decimal" disabled={busy || loading}
            onChange={event => { setHire(event.target.value); setPreview(undefined); }} />
        </label>
        <label className="space-y-1 sm:col-span-2">
          <span className="font-medium">Review reason</span>
          <input className={field} value={reason} maxLength={500} disabled={busy || loading}
            onChange={event => { setReason(event.target.value); setPreview(undefined); }} />
        </label>
      </div>}
      <button type="button" className={button} disabled={busy || loading || !contact ||
        (!keepCharge && (!rateId || reviewedHireCents == null || reason.trim().length < 5))}
        onClick={() => void run(async () => {
          setPreview(undefined);
          setPreview(await request<ReplacementPreview>('preview-flight-replacement', { flightId, ...fields }));
        })}>Preview replacement</button>
      {preview && <div className="space-y-2 rounded-lg border border-blue-200 bg-blue-50 p-3 dark:border-blue-800 dark:bg-blue-950/40">
        <p><strong>{preview.quote.contactName}</strong> · {preview.quote.rateName} · {preview.quote.flightDate}</p>
        <p>Hire {money.format(preview.quote.hireCents / 100)} · Levies {money.format(preview.quote.levyCents / 100)}{preview.quote.scholarshipCents
          ? ` · Scholarship contribution ${money.format(preview.quote.scholarshipCents / 100)}` : ''} · <strong>{money.format(preview.quote.totalCents / 100)} incl. GST</strong></p>
        {preview.accounting && <p>Xero account {preview.accounting.accountCode} · GST {preview.accounting.taxType}</p>}
        <button type="button" className={primary} disabled={busy || loading || postingPaused}
          onClick={() => change('issue-flight-replacement', { ...fields, fingerprint: preview.fingerprint }, 'Created and verified the replacement invoice in Xero.')}>
          Approve and create replacement
        </button>
      </div>}
      {loading && <p role="status">Checking Xero details…</p>}
      {error && <p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
    </section>
  );
}
