import { useSavedBalanceUpdates } from '../../hooks/useSavedBalanceUpdates';
import { lastBalanceCheck } from '../../utils/balancePresentation';
import { Link, useSearchParams } from 'react-router-dom';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, ClipboardCheck, RefreshCw } from 'lucide-react';
import { PortalSectionLoader } from '../Layout/PortalSectionLoader';
import { supabase } from '../../lib/supabase';
import { getSupabaseFunctionErrorMessage } from '../../lib/supabaseFunctionErrors';
import { xeroAccountingReviewLink } from '../../utils/settingsDeepLink';
import { useFinancialProviders } from '../../context/financialProviderState';
import { FlightInvoiceReplacement, VoidFlightInvoice, type ReplacementStage } from './FlightInvoiceReplacement';
import { FlightObservations } from './FlightObservations';
import { ExistingFlightShareEditor } from './ExistingFlightShareEditor';
import { InvoiceCreditReview } from './InvoiceReviewControls';
import { XeroInvoiceContactPicker, type XeroInvoiceContact } from './XeroInvoiceContactPicker';

type HirePricing = 'aircraft' | 'hourly' | 'total';
type ReviewedHourlyRates = { soloCents?: number; dualCents?: number };
type ReportedTopup = { amount?: number; method?: string; reference?: string; paidOn?: string };
type PrepaidOverride = { reason: string; availableCents: number; requiredCents: number };
type ChargeCorrection = {
  originalTotalCents: number;
  correctedTotalCents: number;
  differenceCents: number;
  levyCents: number;
  originalLevyCents?: number;
  hireCents?: number;
  rateName?: string;
  accountCode?: string;
  itemCode?: string;
  amountDueCents: number;
  reason: string;
};
type OverpaymentChange = {
  allocatedCents: number;
  targetCents: number;
  availableCents: number;
  dueCents: number;
};
type OverpaymentPreview = OverpaymentChange & { fingerprint: string };
type Review = {
  status: 'issuing' | 'invoiced' | 'correction_required' | 'excluded';
  historicalInvoice?: boolean;
  invoiceNumber?: string;
  invoiceId?: string;
  invoiceStatus?: string;
  amountDueCents?: number;
  approvedTotalCents?: number;
  prepaidAllocationCents?: number | null;
  allowsPartialCredit?: boolean;
  canVoid?: boolean;
  replacement?: ReplacementStage | null;
  replacedInvoices?: { id: string; number: string }[];
  chargeCorrection?: ChargeCorrection;
  invoiceEdit?: { phase: 'releasing' | 'awaiting_approval' | 'applying'; creditCents: number; releasedCents: number };
  canPreviewOverpayment?: boolean;
  overpaymentOperation?: OverpaymentChange & { canCancel?: boolean };
  creditReviewRequired?: boolean;
  reason?: string;
  noInvoiceCategory?: string;
  lastError?: string;
  deliveryStatus?: 'sending' | 'sent' | 'needs_review';
  deliveryMode?: 'xero_email' | 'stripe_link';
  quote?: { mode: string; rateId: string; rateName?: string; fuelLevyCents?: number; hireCents?: number; levyCents?: number; contactId?: string; contactName?: string; alternatePayer?: boolean; visitorReference?: string; hasAdjustments?: boolean; reviewedHireCents?: number | null; reviewedHourlyRates?: ReviewedHourlyRates; reason?: string; scholarshipCents?: number; prepaidOverride?: PrepaidOverride; bookingChangeRequiresReview?: boolean };
};
type PilotCredit = { contactId: string; prepaidCents: number; checkedAt: string };
type Flight = {
  id: string; startedAt: string; aircraft: string; payer: string; instructor?: string;
  hours: number; dualHours: number; soloHours: number; hold?: string; review?: Review;
  observations?: string; canRecordNoInvoice?: boolean; privateInstruction?: boolean; sharedCharge?: boolean;
  topup?: ReportedTopup | null;
  sharedInvoiceStatus?: Exclude<InvoiceStatus, 'excluded'>;
  suggestedRate?: { id: string; name: string } | null;
  deliveryPreference?: 'xero_email' | 'stripe_link';
  prepaidContactId?: string | null;
  prepaidCredit?: PilotCredit | null;
  visitor?: { usesSharedContact: boolean; email: string | null; paymentNeedsReview?: string } | null;
};
type Preview = {
  options: { id: string; label: string; trialEdit?: boolean; chargeType?: string; soloRate?: number; dualRate?: number; requiresReviewedHire?: boolean }[];
  canSelectPayer?: boolean;
  needsXeroContact?: boolean;
  sharePilotId?: string;
  payerBalance?: PrepaidBalance;
  hourlyHireHours?: { solo: number; dual: number };
  topup?: ReportedTopup | null;
  flightDate: string; fingerprint?: string; hold?: string; approvedSplit?: boolean; requiresReviewedHire?: boolean; staleChargeCorrection?: boolean;
  canEditAfterEndTimeChange?: boolean;
  accounting?: { accountCode: string; taxType: string } | { issue: string } | null;
  candidates?: { id: string; number: string; totalCents: number; status: string }[];
  quote?: {
    mode: string; rateName: string; visitorReference?: string; alternatePayer?: boolean; alternatePayerReference?: string; contactId: string; contactName: string; dueDate?: string; prepaidRequiredCents?: number | null; hireCents: number; levyCents: number; totalCents: number; scholarshipCents?: number;
    soloRate: number; dualRate: number; hourlyHireBasis?: 'solo' | 'dual'; reviewedHourlyRates?: ReviewedHourlyRates; clubFundedCents?: number | null; lines: { levies: { name: string; quantity: number; unitAmount: number }[] };
  };
};
type PrepaidBalance = { checkedAt?: string; availableCents: number; contactId: string; creditNoteCents?: number } | { checkedAt?: never; availableCents: null; contactId: null; creditNoteCents?: never };

type FlightPage = {
  flights: Flight[]; total: number; pageSize: number;
  creditReceipt?: { requestId: string; invoiceId: string; appliedCents: number; prepaidBalance?: PrepaidBalance } | null;
};
const invoiceStatuses = [
  ['awaiting', 'Awaiting approval'],
  ['attention', 'Needs attention'],
  ['outstanding', 'Outstanding in Xero'],
  ['paid', 'Paid in Xero'],
  ['excluded', 'No invoice'],
] as const;
type InvoiceStatus = typeof invoiceStatuses[number][0];
type InvoiceFilters = { search: string; statuses: InvoiceStatus[]; billing: string; from: string; to: string };
const emptyFilters: InvoiceFilters = { search: '', statuses: [], billing: '', from: '', to: '' };
const hasInvoiceFilters = ({ search, statuses, billing, from, to }: InvoiceFilters) =>
  Boolean(search || statuses.length || billing || from || to);
type FlightTask = { state: 'queued' | 'working' | 'complete' | 'error'; message: string };
type ActionResult = { review?: Review; prepaidBalance?: PrepaidBalance };
type BalanceEntry = { balance?: PrepaidBalance; expiresAt: number };
const balanceKey = (flight: Flight) => {
  const quote = flight.review?.quote;
  return (quote?.alternatePayer && !quote.visitorReference ? quote.contactId : flight.prepaidContactId) ?? flight.id;
};
// This is the Pilot accounts figure. The allocation controls also include credit notes.
function rowCredit(flight: Flight, recent: Record<string, PilotCredit>) {
  const contact = balanceKey(flight);
  const quote = flight.review?.quote;
  if (flight.sharedCharge || flight.visitor?.usesSharedContact || quote?.visitorReference ||
      (quote?.contactId && quote.contactId !== contact)) return null;
  const saved = flight.prepaidCredit?.contactId === contact ? flight.prepaidCredit : null;
  const updated = recent[contact];
  return updated && (!saved || Date.parse(updated.checkedAt) > Date.parse(saved.checkedAt)) ? updated : saved;
}
const balanceLifetimeMs = 60_000;
const maxQueuedActions = 8;

const currency = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });
const money = (cents?: number | null) => cents == null ? '—' : currency.format(cents / 100);
const dollarInput = (cents?: number) => cents === undefined ? '' : (cents / 100).toFixed(2);
const readCents = (text: string, fieldName: string) => {
  const value = text.trim();
  if (!value) return undefined;
  const cents = Math.round(Number(value) * 100);
  if (!/^\d+(\.\d{1,2})?$/.test(value) || !Number.isSafeInteger(cents)) {
    throw new Error(`Enter the ${fieldName} as dollars and cents.`);
  }
  return cents;
};
const localDate = new Intl.DateTimeFormat('en-AU', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Australia/Melbourne' });
class InvoiceResponseLost extends Error {}
const request = async <T,>(action: string, body: Record<string, unknown> = {}) => {
  const { data, error } = await supabase.functions.invoke('xero-sync', {
    body: { action, ...body },
    ...(action === 'list-manual-flight-invoices' && body.creditRequestId ? { timeout: 5000 } : {}),
  });
  if (error && (['FunctionsFetchError', 'FunctionsRelayError', 'AbortError'].includes(error.name) || error instanceof TypeError || error instanceof SyntaxError)) {
    throw new InvoiceResponseLost('Connection interrupted. Check the invoice status before trying again.');
  }
  if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'The invoice action could not be confirmed.'));
  if (data?.error) throw new Error(data.error);
  return data as T;
};
function matchesAppliedCredit(flight: Flight, review: Review | undefined, amountCents: number): review is Review {
  const before = flight.review;
  return Boolean(before?.invoiceId && before.amountDueCents != null && before.quote?.contactId &&
    review?.invoiceId === before.invoiceId && review.quote?.contactId === before.quote.contactId &&
    review.status === 'invoiced' && !review.creditReviewRequired && !review.lastError &&
    review.amountDueCents === before.amountDueCents - amountCents);
}

// Read the portal's verified allocation record. Never repeat a payment after a lost response.
async function recoverFlightCredit(flight: Flight, creditRequestId: string, amountCents: number,
  updateFlight: (id: string, patch: Partial<Flight>) => void) {
  let latest: Flight | undefined;
  for (const delay of [0, 1000, 2500]) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    const page = await request<FlightPage>('list-manual-flight-invoices', {
      flightId: flight.id, creditRequestId,
    }).catch(() => undefined);
    const receipt = page?.creditReceipt;
    const updated = page?.flights?.[0];
    if (updated?.id !== flight.id) continue;
    latest = updated;
    const review = updated.review;
    if (receipt && receipt.requestId === creditRequestId && receipt.appliedCents === amountCents &&
        matchesAppliedCredit(flight, review, amountCents) && receipt.invoiceId === review.invoiceId) {
      return { review, prepaidBalance: receipt.prepaidBalance };
    }
  }
  if (latest) updateFlight(flight.id, latest);
}
const field = 'w-full rounded-md border border-slate-300 px-3 py-2 dark:border-slate-600 dark:bg-slate-900';
const actionClass = 'inline-flex min-h-9 items-center justify-center gap-2 rounded-lg border border-blue-200 bg-white px-3 py-2 text-sm font-semibold text-blue-800 hover:bg-blue-50 focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-900 dark:text-blue-200 dark:hover:bg-slate-800';
const primaryAction = 'inline-flex min-h-10 items-center rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50';
const message = (error: unknown) => error instanceof Error ? error.message : 'Try the invoice action again.';
const queueColumns = 'sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_6rem_6.5rem_5.5rem]';

function InvoiceQueueFilters({ filters, onApply }: { filters: InvoiceFilters; onApply: (value: InvoiceFilters) => void }) {
  const [draft, setDraft] = useState(filters);
  const fieldId = useId();
  const change = (name: Exclude<keyof InvoiceFilters, 'statuses'>, value: string) =>
    setDraft(current => ({ ...current, [name]: value }));
  const invalidDates = Boolean(draft.from && draft.to && draft.from > draft.to);
  const additionalFilters = [draft.billing, draft.from, draft.to].filter(Boolean).length;

  return <form aria-label="Filter flight invoices" className="space-y-3 rounded-xl border border-gray-200 bg-gray-50 p-3 sm:p-4 dark:border-slate-700 dark:bg-slate-800/50"
    onSubmit={event => {
      event.preventDefault();
      if (!invalidDates) onApply({ ...draft, search: draft.search.trim() });
    }}>
    <div className="flex flex-wrap items-center gap-2">
      <label className="min-w-0 flex-1 basis-48">
        <span className="sr-only">Search flight invoices</span>
        <input type="search" className={field} maxLength={100} placeholder="Pilot, aircraft or invoice number"
          value={draft.search} onChange={event => change('search', event.target.value)} />
      </label>
      <button type="submit" className={primaryAction} disabled={invalidDates}>Apply filters</button>
      {(hasInvoiceFilters(draft) || hasInvoiceFilters(filters)) &&
        <button type="button" className={actionClass} onClick={() => { setDraft(emptyFilters); onApply(emptyFilters); }}>Clear filters</button>}
    </div>
    <fieldset className="min-w-0" aria-describedby={`${fieldId}-status-help`}>
      <legend className="sr-only">Invoice status</legend>
      <div className="flex flex-wrap gap-2">
        {invoiceStatuses.map(([status, label]) => (
          <label key={status} className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 has-[:checked]:border-blue-600 has-[:checked]:bg-blue-50 dark:border-slate-600 dark:bg-slate-900 dark:has-[:checked]:border-blue-400 dark:has-[:checked]:bg-blue-950">
            <input type="checkbox" className="size-4 shrink-0 accent-blue-700" checked={draft.statuses.includes(status)}
              onChange={event => {
                const checked = event.target.checked;
                setDraft(current => ({
                  ...current,
                  statuses: checked ? [...current.statuses, status] : current.statuses.filter(value => value !== status),
                }));
              }} />
            {label}
          </label>
        ))}
      </div>
      <p id={`${fieldId}-status-help`} className="sr-only">
        Select any statuses, or leave them all unchecked to show every status.
      </p>
    </fieldset>
    <details className="border-t border-slate-200 pt-1 dark:border-slate-700">
      <summary className="min-h-9 cursor-pointer py-2 font-medium focus-visible:outline-blue-500">
        Date and billing type{additionalFilters > 0 && ` (${additionalFilters})`}
      </summary>
      <div className="grid gap-3 pb-1 sm:grid-cols-3">
        <div className="min-w-0">
          <label htmlFor={`${fieldId}-billing`} className="mb-1 block font-medium">Billing type</label>
          <select id={`${fieldId}-billing`} className={field} value={draft.billing} onChange={event => change('billing', event.target.value)}>
            <option value="">All billing types</option>
            <option value="payg">PAYG</option>
            <option value="prepaid">Pre-Paid</option>
          </select>
        </div>
        <label className="block min-w-0">
          <span className="mb-1 block font-medium">Flight date from</span>
          <input type="date" className={field} aria-invalid={invalidDates} value={draft.from} onChange={event => change('from', event.target.value)} />
        </label>
        <label className="block min-w-0">
          <span className="mb-1 block font-medium">Flight date to</span>
          <input type="date" className={field} aria-invalid={invalidDates} value={draft.to} onChange={event => change('to', event.target.value)} />
        </label>
      </div>
    </details>
    {invalidDates && <p role="alert" className="text-red-700 dark:text-red-300">The end date must be on or after the start date.</p>}
  </form>;
}

function displayStatus(flight: Flight) {
  if (flight.sharedCharge) {
    const status = invoiceStatuses.find(([key]) => key === flight.sharedInvoiceStatus)?.[1];
    return status ? `Shared charge · ${status}` : 'Shared charge';
  }
  const r = flight.review;
  if (flight.visitor?.paymentNeedsReview) return 'Stripe payment needs review';
  if (r?.invoiceEdit) return r.invoiceEdit.phase === 'awaiting_approval' ? 'Invoice edit awaiting approval' : 'Invoice edit in progress';
  if (r?.status === 'correction_required') return r.invoiceId ? 'Invoice correction required' : 'Flight changed · review required';
  if (r?.replacement?.stage === 'voiding') return 'Void awaiting verification';
  if (r?.replacement?.stage === 'voided') return 'Voided · replacement needed';
  if (r?.replacement?.stage === 'issuing') return 'Replacement approved · check Xero';
  if (r?.status === 'issuing') return 'Approved · check Xero posting';
  if (r?.status === 'excluded') return r.noInvoiceCategory ? `${r.noInvoiceCategory} · No invoice` : 'No invoice';
  if (r?.creditReviewRequired) return 'Credit allocation needs review';
  if (r?.status === 'invoiced') {
    if (r.invoiceStatus === 'DRAFT' || r.invoiceStatus === 'SUBMITTED') return 'Unapproved in Xero';
    if (r.invoiceStatus === 'VOIDED' || r.invoiceStatus === 'DELETED') return 'Voided or deleted in Xero';
    if (r.amountDueCents == null) return 'Invoice created · balance unconfirmed';
    if (!['AUTHORISED', 'PAID'].includes(r.invoiceStatus ?? '') || r.amountDueCents < 0 ||
        (r.invoiceStatus === 'PAID' && r.amountDueCents !== 0)) return 'Invoice status needs attention';
    return r.amountDueCents === 0 ? 'Paid in Xero' : 'Outstanding in Xero';
  }
  return flight.hold ? 'Needs review' : 'Awaiting invoice approval';
}

function statusTone(flight: Flight) {
  if (flight.sharedCharge) {
    if (flight.sharedInvoiceStatus === 'paid') return 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950/70 dark:text-emerald-200';
    if (flight.sharedInvoiceStatus === 'attention') return 'bg-amber-100 text-amber-900 dark:bg-amber-950/70 dark:text-amber-200';
    return 'bg-blue-50 text-blue-900 dark:bg-blue-950 dark:text-blue-200';
  }
  const review = flight.review;
  if (flight.visitor?.paymentNeedsReview || (flight.hold && review?.status !== 'excluded') || review?.status === 'correction_required' || review?.status === 'issuing' || review?.creditReviewRequired) {
    return 'bg-amber-100 text-amber-900 dark:bg-amber-950/70 dark:text-amber-200';
  }
  if (review?.status === 'invoiced' && displayStatus(flight) === 'Paid in Xero') return 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950/70 dark:text-emerald-200';
  if (review?.status === 'excluded') return 'bg-gray-100 text-gray-700 dark:bg-slate-800 dark:text-slate-200';
  return 'bg-blue-50 text-blue-900 dark:bg-blue-950 dark:text-blue-200';
}

export function ManualFlightInvoiceApprovals() {
  const [params] = useSearchParams();
  const flightId = params.get('flight') ?? '';
  const status = invoiceStatuses.find(([value]) => value === params.get('status'))?.[0];
  return <FlightInvoiceQueue key={`${flightId}:${status ?? ''}`} flightId={flightId} initialStatus={status} />;
}

function FlightInvoiceQueue({ flightId, initialStatus }: { flightId: string; initialStatus?: InvoiceStatus }) {
  const [data, setData] = useState<FlightPage>();
  const [page, setPage] = useState(0);
  const [filters, setFilters] = useState<InvoiceFilters>(() => initialStatus ? { ...emptyFilters, statuses: [initialStatus] } : emptyFilters);
  const activeFilters = hasInvoiceFilters(filters);
  const [revision, setRevision] = useState(0);
  const [actionRevision, setActionRevision] = useState(0);
  const filteredRevision = activeFilters ? actionRevision : 0;
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState(flightId);
  const [tasks, setTasks] = useState<Record<string, FlightTask>>({});
  const [unconfirmedCredits, setUnconfirmedCredits] = useState<Record<string, string>>({});
  const [recentCredits, setRecentCredits] = useState<Record<string, PilotCredit>>({});
  const [balanceVersions, setBalanceVersions] = useState<Record<string, number>>({});
  const writeTail = useRef(Promise.resolve());
  const balanceTail = useRef(Promise.resolve());
  const pendingFlights = useRef(new Set<string>());
  const balances = useRef(new Map<string, BalanceEntry>());
  const rowVersion = useRef(0);
  const rowUpdates = useRef(new Map<string, { version: number; patch: Partial<Flight> }>());

  const updateFlight = useCallback((id: string, patch: Partial<Flight>) => {
    rowUpdates.current.set(id, { version: ++rowVersion.current, patch });
    setData(current => current && ({ ...current, flights: current.flights.map(flight =>
      flight.id === id ? { ...flight, ...patch } : flight) }));
  }, []);

  const refreshFlight = useCallback(async (id: string) => {
    const result = await request<FlightPage>('list-manual-flight-invoices', { flightId: id });
    if (result.flights[0]) updateFlight(id, result.flights[0]);
  }, [updateFlight]);

  useEffect(() => {
    let active = true;
    const versionAtRequest = rowVersion.current;
    setLoading(true);
    setError('');
    request<FlightPage>('list-manual-flight-invoices', { page, ...(flightId && { flightId }), ...(activeFilters && { filters }) })
      .then(result => {
        if (!active) return;
        const lastPage = Math.max(0, Math.ceil(result.total / result.pageSize) - 1);
        if (page > lastPage) { setPage(lastPage); return; }
        setData({ ...result, flights: result.flights.map(flight => {
          const updated = rowUpdates.current.get(flight.id);
          return updated && updated.version > versionAtRequest ? { ...flight, ...updated.patch } : flight;
        }) });
      })
      .catch(error => { if (active) setError(message(error)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [page, revision, filteredRevision, flightId, activeFilters, filters]);

  const rememberCredit = useCallback((balance: PrepaidBalance) => {
    if (!balance.contactId || balance.availableCents == null) return;
    const { contactId, checkedAt = new Date().toISOString() } = balance;
    const prepaidCents = balance.availableCents - (balance.creditNoteCents ?? 0);
    if (!Number.isSafeInteger(prepaidCents) || prepaidCents < 0) return;
    setRecentCredits(current => {
      const previous = current[contactId];
      if (previous && Date.parse(previous.checkedAt) >= Date.parse(checkedAt)) return current;
      return { ...current, [contactId]: { contactId, prepaidCents, checkedAt } };
    });
  }, []);

  const refreshBalance = useCallback((key: string, balance?: PrepaidBalance) => {
    if (balance) rememberCredit(balance);
    balances.current.set(key, { balance, expiresAt: balance ? Date.now() + balanceLifetimeMs : 0 });
    setBalanceVersions(current => ({ ...current, [key]: (current[key] ?? 0) + 1 }));
  }, [rememberCredit]);

  const readBalance = useCallback((id: string, key: string, signal: AbortSignal) => {
    const result = balanceTail.current.then(async () => {
      signal.throwIfAborted();
      const cached = balances.current.get(key);
      if (cached?.balance && cached.expiresAt > Date.now()) return cached.balance;
      const balance = await request<PrepaidBalance>('get-manual-flight-prepaid-balance', { flightId: id, forceRefresh: cached?.expiresAt === 0 });
      const latest = balances.current.get(key);
      if (latest === cached) {
        balances.current.set(key, { balance, expiresAt: Date.now() + balanceLifetimeMs });
        rememberCredit(balance);
      }
      return (latest !== cached ? latest?.balance : null) ?? balance;
    });
    balanceTail.current = result.then(() => undefined, () => undefined);
    return result;
  }, [rememberCredit]);

  const runAction = async (flight: Flight, action: string, payload: Record<string, unknown>, success: string) => {
    const id = flight.id;
    if (pendingFlights.current.has(id)) throw new Error('An action is already queued for this flight.');
    if (pendingFlights.current.size >= maxQueuedActions) throw new Error('The Xero queue is full. Wait for a queued action to finish.');
    pendingFlights.current.add(id);
    const show = (task: FlightTask) => setTasks(current => ({ ...current, [id]: task }));
    const localReview = ['exclude-manual-flight-invoice', 'share-manual-flight-charge'].includes(action);
    show({ state: 'queued', message: localReview ? 'Review queued' : 'Queued for Xero' });
    const work = writeTail.current.then(async () => {
      show({ state: 'working', message: localReview ? 'Saving review…' : 'Processing in Xero…' });
      const key = balanceKey(flight);
      try {
        const creditRequestId = action === 'apply-manual-flight-credit' ? crypto.randomUUID() : undefined;
        let result: ActionResult;
        let confirmation = success;
        try {
          result = await request<ActionResult>(action, { flightId: id, confirm: true, ...payload, creditRequestId });
          if (creditRequestId && typeof payload.amountCents === 'number' &&
              !matchesAppliedCredit(flight, result?.review, payload.amountCents)) throw new InvoiceResponseLost();
        } catch (error) {
          if (!(error instanceof InvoiceResponseLost) || !creditRequestId || typeof payload.amountCents !== 'number') throw error;
          show({ state: 'working', message: 'Checking credit payment…' });
          const recovered = await recoverFlightCredit(flight, creditRequestId, payload.amountCents, updateFlight);
          if (!recovered) {
            const invoiceId = flight.review?.invoiceId;
            if (invoiceId) setUnconfirmedCredits(current => ({ ...current, [id]: invoiceId }));
            show({ state: 'error', message: 'Credit payment unconfirmed. Select Refresh from Xero and check the balance before applying more credit.' });
            return false;
          }
          result = recovered;
          confirmation = `Xero confirmed ${money(payload.amountCents)} in credit. ${money(recovered.review.amountDueCents)} remaining.`;
        }
        if (action === 'refresh-manual-flight-invoice' && result.review?.invoiceId === flight.review?.invoiceId &&
            result.review?.amountDueCents != null && !result.review.creditReviewRequired && !result.review.lastError) {
          setUnconfirmedCredits(current => {
            if (!current[id]) return current;
            const next = { ...current };
            delete next[id];
            return next;
          });
        }
        if (result.review) updateFlight(id, { review: result.review });
        else await refreshFlight(id);
        const updatedKey = result.review ? balanceKey({ ...flight, review: result.review }) : key;
        if (result.prepaidBalance && (result.prepaidBalance.contactId === updatedKey || updatedKey === id)) {
          refreshBalance(updatedKey, result.prepaidBalance);
        }
        else if (['apply-manual-flight-credit', 'apply-flight-overpayment', 'resume-flight-overpayment',
          'confirm-manual-flight-credit-review', 'refresh-manual-flight-invoice',
          'submit-flight-invoice-edit', 'approve-flight-invoice-edit', 'resume-flight-invoice-edit'].includes(action)) refreshBalance(key);
        show({ state: 'complete', message: confirmation });
        return true;
      } catch (error) {
        // A timeout can occur after Xero has accepted an action. Reload only its flight record.
        await refreshFlight(id).catch(() => undefined);
        if (action === 'apply-manual-flight-credit' ||
            action === 'approve-manual-flight-invoice' && /verified Xero credit .*short/i.test(message(error)) ||
            ['apply-flight-overpayment', 'resume-flight-overpayment', 'submit-flight-invoice-edit',
              'resume-flight-invoice-edit'].includes(action)) refreshBalance(key);
        show({ state: 'error', message: message(error) });
        return false;
      } finally {
        pendingFlights.current.delete(id);
        setActionRevision(value => value + 1);
      }
    });
    writeTail.current = work.then(() => undefined, () => undefined);
    return work;
  };

  const pendingCount = Object.values(tasks).filter(task => task.state === 'queued' || task.state === 'working').length;
  useEffect(() => {
    if (pendingCount === 0) return;
    const confirmLeaving = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener('beforeunload', confirmLeaving);
    return () => window.removeEventListener('beforeunload', confirmLeaving);
  }, [pendingCount]);

  useSavedBalanceUpdates(Boolean(data?.flights.length) && !selectedId && !pendingCount, async () => {
    if (!loading) setRevision(value => value + 1);
  });
  const totalPages = Math.ceil((data?.total ?? 0) / (data?.pageSize || 1));
  return (
    <section aria-label="Flight invoice approvals" aria-busy={loading} className="space-y-4 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-semibold text-gray-900 dark:text-slate-100">{flightId ? 'Selected flight' : 'Flights from 1 December 2026'}</p>
          {flightId && <Link className="text-blue-700 underline dark:text-blue-300" to="/financial-dashboard?view=flight-invoices">Show all flight invoices</Link>}
          <p className="mt-1 leading-5 text-gray-600 dark:text-slate-300">Review each charge before creating its Xero invoice. You can apply available credit to PAYG and Pre-Paid invoices.</p>
        </div>
        <button type="button" className={actionClass} disabled={loading} onClick={() => setRevision(v => v + 1)}>
          <RefreshCw className="h-4 w-4" aria-hidden="true" /> {loading && data ? 'Refreshing…' : 'Refresh queue'}
        </button>
      </div>
      {!flightId && <InvoiceQueueFilters filters={filters} onApply={value => {
        setFilters(value);
        setData(undefined);
        setSelectedId('');
        setPage(0);
        setRevision(current => current + 1);
      }} />}
      {pendingCount > 0 && <p role="status" className="text-sm text-blue-800 dark:text-blue-200">
        {pendingCount} {pendingCount === 1 ? 'action' : 'actions'} in the queue. You can keep reviewing flights while they run.
      </p>}
      {loading && !data && <PortalSectionLoader compact message="Loading flight invoices" />}
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800 dark:bg-red-950/50 dark:text-red-200">{error}</p>}
      {data && data.total > 0 && <p className="text-xs text-gray-600 dark:text-slate-300">{data.total} {data.total === 1 ? 'flight log' : 'flight logs'} · Page {page + 1} of {totalPages}</p>}
      {data && data.total === 0 && <div className="rounded-xl border border-dashed border-gray-300 p-5 text-center dark:border-slate-700">
        <ClipboardCheck className="mx-auto mb-2 h-5 w-5 text-gray-500" aria-hidden="true" />
        <p>{flightId ? 'This flight is outside the invoice review queue.' : activeFilters ? 'No flight invoices match these filters.' : 'No flight logs are available for invoicing in this period.'}</p>
      </div>}
      {data && !data.flights.length && totalPages > 0 && <p>No flights on this page. Go back to the previous page to continue reviewing.</p>}
      {Boolean(data?.flights.length) && <>
      <div className={`hidden gap-x-3 px-4 text-xs font-medium text-slate-600 sm:grid dark:text-slate-300 ${queueColumns}`} aria-hidden="true">
        <span>Flight</span><span>Invoice</span><span className="text-right">Balance due</span>
        <span className="text-right">Prepaid credit</span>
      </div>
      <ul className="space-y-2">
        {data?.flights.map(flight => {
          const open = flight.id === selectedId;
          const task = tasks[flight.id];
          const processing = task?.state === 'queued' || task?.state === 'working';
          const review = flight.review;
          const due = review?.invoiceStatus === 'AUTHORISED' || review?.invoiceStatus === 'PAID' ? review.amountDueCents : null;
          const credit = rowCredit(flight, recentCredits);
          const creditId = `flight-invoice-credit-${flight.id}`;
          const statusId = `flight-invoice-state-${flight.id}`;
          const balanceId = `flight-invoice-balance-${flight.id}`;
          return <li key={flight.id} className={`min-w-0 rounded-xl border ${open ? 'border-blue-300 dark:border-blue-800' : 'border-gray-200 dark:border-slate-700'}`}>
            <button type="button" aria-expanded={open}
              aria-label={`Review ${flight.payer} flight on ${flight.aircraft}`}
              aria-describedby={`${statusId} ${balanceId} ${creditId}`}
              onClick={() => setSelectedId(open ? '' : flight.id)}
              className={`grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 rounded-xl p-3 text-left hover:bg-gray-50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 sm:px-4 dark:hover:bg-slate-800/70 ${queueColumns}`}>
              <span className="min-w-0">
                <span className="block break-words font-semibold">{flight.payer}{flight.visitor && <span className="ml-2 text-xs font-normal text-gray-600 dark:text-slate-300">Visitor</span>}</span>
                <span className="mt-1 block text-xs text-gray-600 dark:text-slate-300">{flight.aircraft} · {localDate.format(new Date(flight.startedAt))} · <span className="whitespace-nowrap">{flight.hours} h</span></span>
              </span>
              <span id={statusId} className="col-span-2 col-start-1 row-start-2 min-w-0 sm:col-span-1 sm:col-start-2 sm:row-start-1">
                <span className={`inline-block rounded-full px-2.5 py-1 text-xs font-semibold ${statusTone(flight)}`}>{processing ? task.message : displayStatus(flight)}</span>
                {flight.review?.invoiceNumber && <span className="mt-1 block break-words text-xs text-gray-600 dark:text-slate-300">{flight.review.invoiceNumber}</span>}
                {!flight.review && !flight.hold && flight.suggestedRate && <span className="mt-1 block text-xs text-gray-600 dark:text-slate-300">Proposed rate {flight.suggestedRate.name}</span>}
                {flight.topup && <span className="mt-1 block text-xs font-semibold text-amber-800 dark:text-amber-200">Top-up reported</span>}
              </span>
              <span id={balanceId} className="col-start-1 row-start-3 text-xs text-slate-600 sm:col-start-3 sm:row-start-1 sm:text-right dark:text-slate-300">
                <span className="block sm:sr-only">Balance due</span>
                <span className="font-semibold tabular-nums text-slate-900 dark:text-slate-100">{money(due)}</span>
              </span>
              <span id={creditId} className="col-start-2 row-start-3 text-right text-xs text-slate-600 sm:col-start-4 sm:row-start-1 dark:text-slate-300"
                title={credit ? lastBalanceCheck(credit.checkedAt) : 'No saved balance for a single payer'}>
                <span className="block sm:sr-only">Prepaid credit</span>
                <span className="font-semibold tabular-nums text-slate-900 dark:text-slate-100">{money(credit?.prepaidCents)}</span>
                {credit && review?.quote?.alternatePayer && <span className="block max-w-32 [overflow-wrap:anywhere]">For {review.quote.contactName || 'alternate payer'}</span>}
              </span>
              <span className="col-start-2 row-start-1 flex shrink-0 items-center justify-end gap-1 text-sm font-semibold text-blue-700 sm:col-start-5 dark:text-blue-300">
                {open ? 'Close' : 'Review'} <ChevronDown className={`h-4 w-4 ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
              </span>
            </button>
            {task && !processing && <p role={task.state === 'error' ? 'alert' : 'status'}
              className={`px-3 pb-2 text-xs ${task.state === 'error' ? 'text-red-700 dark:text-red-300' : 'text-emerald-800 dark:text-emerald-200'}`}>
              {task.message}
            </p>}
            {open && flight.sharedCharge && <div className="space-y-3 border-t border-gray-200 p-3 dark:border-slate-700 sm:p-4">
              <FlightObservations observations={flight.observations} />
              {flight.topup && <TopupReport topup={flight.topup} />}
              <Link className={actionClass} to={`/financial-dashboard?view=shared-flights&flight=${encodeURIComponent(flight.id)}`}>View payer shares</Link>
            </div>}
            {open && !flight.sharedCharge && flight.review?.historicalInvoice && <div className="space-y-3 rounded-b-xl border-t border-slate-200 p-4 text-sm dark:border-slate-700">
              <p>Matched to an invoice issued before portal billing using the Xero contact, flight date, aircraft and logged hours.</p>
              {flight.review.lastError && <p role="status" className="text-amber-800 dark:text-amber-200">{flight.review.lastError}</p>}
              <div className="flex flex-wrap gap-2">
                <a className={actionClass} target="_blank" rel="noreferrer"
                  href={`https://go.xero.com/AccountsReceivable/View.aspx?InvoiceID=${encodeURIComponent(flight.review.invoiceId ?? '')}`}>Open {flight.review.invoiceNumber} in Xero</a>
                {flight.review.status === 'invoiced' && <button type="button" className={actionClass} disabled={processing}
                  onClick={() => void runAction(flight, 'refresh-manual-flight-invoice', {}, 'Xero status refreshed.')}>Refresh from Xero</button>}
              </div>
            </div>}
            {open && !flight.sharedCharge && !flight.review?.historicalInvoice && <FlightApproval flight={flight} processing={processing} credit={credit}
              creditUnconfirmed={Boolean(review?.invoiceId && unconfirmedCredits[flight.id] === review.invoiceId)}
              balanceVersion={balanceVersions[balanceKey(flight)] ?? 0} readBalance={readBalance}
              onRefreshBalance={() => refreshBalance(balanceKey(flight))}
              onAction={(action, payload, success) => runAction(flight, action, payload, success)}
              onChanged={() => {
                void refreshFlight(flight.id).then(() => setActionRevision(value => value + 1)).catch(error => setError(message(error)));
              }} />}
          </li>;
        })}
      </ul></>}
      {totalPages > 1 && <nav aria-label="Flight invoice pages" className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <button type="button" className={actionClass} disabled={loading || page === 0} onClick={() => { setSelectedId(''); setPage(v => v - 1); }}>Previous page</button>
        <button type="button" className={actionClass} disabled={loading || page + 1 >= totalPages}
          onClick={() => { setSelectedId(''); setPage(v => v + 1); }}>Next page</button>
      </nav>}
    </section>
  );
}

function ChargeCorrectionTotals({ correction }: { correction: ChargeCorrection }) {
  return <dl className="grid gap-2 rounded-lg bg-slate-50 p-3 sm:grid-cols-3 dark:bg-slate-800">
    <div><dt>Approved total</dt><dd className="font-semibold">{money(correction.originalTotalCents)}</dd></div>
    <div><dt>Corrected total</dt><dd className="font-semibold">{money(correction.correctedTotalCents)}</dd></div>
    <div><dt>{correction.differenceCents < 0 ? 'Credit required' : 'Additional charge'}</dt>
      <dd className="font-semibold">{money(Math.abs(correction.differenceCents))}</dd></div>
  </dl>;
}

function EditedLines({ correction }: { correction: ChargeCorrection }) {
  if (correction.originalLevyCents == null || correction.hireCents == null) return null;
  return <div className="space-y-1 rounded-lg bg-slate-50 p-3 dark:bg-slate-800">
    <p><strong>{correction.rateName}</strong> · Hire {money(correction.hireCents)}</p>
    <p>Levies {money(correction.originalLevyCents)} → {money(correction.levyCents)}</p>
    <p className="break-words text-xs">Xero account {correction.accountCode}{correction.itemCode && ` · ${correction.itemCode}`}</p>
  </div>;
}

function IssuedChargeEditor({ flightId, hours, original, trialRates, onClose, onSaved, onSubmitEdit }: {
  original: Review['quote'];
  trialRates: Preview['options'];
  flightId: string;
  hours?: { solo: number; dual: number };
  onClose: () => void;
  onSaved: () => void;
  onSubmitEdit: (payload: Record<string, unknown>, success: string) => Promise<void>;
}) {
  const [useHourly, setUseHourly] = useState(false);
  const [hireAmount, setHireAmount] = useState(() => dollarInput(original?.hireCents));
  const [removeFuel, setRemoveFuel] = useState(false);
  const [trialRateId, setTrialRateId] = useState('');
  const trial = trialRates.find(rate => rate.id === trialRateId);
  const fuel = original?.fuelLevyCents ?? 0;
  const [soloRate, setSoloRate] = useState('');
  const [dualRate, setDualRate] = useState('');
  const [reason, setReason] = useState('');
  const [editInPlace, setEditInPlace] = useState(true);
  const [proposal, setProposal] = useState<{
    correction: ChargeCorrection & { fingerprint: string; draft?: boolean; creditCents?: number };
    fields: Record<string, unknown>;
  }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const reset = () => { setProposal(undefined); setError(''); };
  const run = async (operation: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try { await operation(); } catch (error) { setError(message(error)); } finally { setBusy(false); }
  };
  const preview = () => void run(async () => {
    setProposal(undefined);
    const changes = trial ? { trialFlight: true, rateId: trial.id } : removeFuel ? { removeFuelLevy: true } : {};
    const fields = useHourly && hours ? { reason, ...changes, reviewedHourlyRates: {
      soloCents: hours.solo > 0 ? readCents(soloRate, 'solo rate') : undefined,
      dualCents: hours.dual > 0 ? readCents(dualRate, 'dual rate') : undefined,
    } } : { reason, ...changes, reviewedHireCents: readCents(hireAmount, 'hire amount') };
    const correction = await request<ChargeCorrection & { fingerprint: string; draft?: boolean; creditCents?: number }>(
      editInPlace ? 'preview-flight-invoice-edit' : 'preview-issued-flight-correction', { flightId, ...fields },
    );
    setProposal({ correction, fields });
  });
  const save = () => void run(async () => {
    if (!proposal) return;
    const payload = { ...proposal.fields, fingerprint: proposal.correction.fingerprint };
    if (editInPlace) {
      await onSubmitEdit(payload, proposal.correction.draft ? 'Saved the draft invoice.' : 'Submitted the edit for approval.');
    } else {
      await request('save-issued-flight-correction', { flightId, ...payload, confirm: true });
      onSaved();
    }
  });
  return <section aria-label="Correct flight charge" className="space-y-3 rounded-xl border border-blue-200 bg-white p-3 dark:border-blue-900 dark:bg-slate-900 sm:p-4">
    <h4 className="font-semibold">Edit invoice charge</h4>
    <p>Enter the hire amount including GST. Levies are shown separately.</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <label>How to record the change
        <select value={editInPlace ? 'edit' : 'adjustment'} disabled={busy} className={field}
          onChange={e => { setEditInPlace(e.target.value === 'edit'); setTrialRateId(''); setRemoveFuel(false); reset(); }}>
          <option value="edit">Edit the original invoice</option>
          <option value="adjustment">Record a separate accounting adjustment</option>
        </select>
      </label>
      {editInPlace && trialRates.length > 0 && <label>Flight rate
        <select value={trialRateId} disabled={busy} className={field} onChange={event => {
          setTrialRateId(event.target.value); setUseHourly(false); setRemoveFuel(false); reset();
        }}>
          <option value="">Keep {original?.rateName || 'current rate'}</option>
          {trialRates.map(rate => <option key={rate.id} value={rate.id}>{rate.label}</option>)}
        </select>
      </label>}
      {trial && <p className="sm:col-span-2 rounded-lg bg-blue-50 p-3 text-blue-900 dark:bg-blue-950/50 dark:text-blue-100">
        Trial flight · No fuel levy. {trial.dualRate && trial.dualRate === trial.soloRate
          ? `Standard hire ${money(Math.round(trial.dualRate * 100))}. ` : ''}
        Check the agreed price below. The Xero contact stays the same.
      </p>}
      {hours && !trial && <label>Correction method
        <select value={useHourly ? 'hourly' : 'total'} disabled={busy} className={field}
          onChange={e => { setUseHourly(e.target.value === 'hourly'); reset(); }}>
          <option value="total">Corrected hire total</option>
          <option value="hourly">Corrected hourly rate</option>
        </select>
      </label>}
      {useHourly && hours ? <>
        {hours.solo > 0 && <label>Solo rate per hour · {hours.solo} h
          <input inputMode="decimal" value={soloRate} disabled={busy} className={field}
            onChange={e => { setSoloRate(e.target.value); reset(); }} />
        </label>}
        {hours.dual > 0 && <label>Dual rate per hour · {hours.dual} h
          <input inputMode="decimal" value={dualRate} disabled={busy} className={field}
            onChange={e => { setDualRate(e.target.value); reset(); }} />
        </label>}
      </> : <label>Corrected hire total incl. GST
        <input inputMode="decimal" value={hireAmount} aria-required="true" disabled={busy} className={field}
          onChange={e => { setHireAmount(e.target.value); reset(); }} />
      </label>}
      {fuel > 0 && !trial && (editInPlace
        ? <label className="flex items-center gap-2 self-end py-2">
          <input type="checkbox" className="h-4 w-4" checked={removeFuel} disabled={busy}
            onChange={event => { setRemoveFuel(event.target.checked); reset(); }} />
          Remove fuel levy ({money(fuel)})
        </label>
        : <p className="self-end py-2">Fuel levy {money(fuel)} retained</p>)}
      {removeFuel && trialRates.length > 0 && <p className="sm:col-span-2">
        This keeps PAYG accounting. For a trial flight, select the gift voucher under Flight rate.
      </p>}
      <label className="sm:col-span-2">Reason for correction
        <input value={reason} aria-required="true" maxLength={500} disabled={busy} className={field}
          onChange={e => { setReason(e.target.value); reset(); }} />
      </label>
    </div>
    {proposal && <>
      {editInPlace ? <p>Original total <strong>{money(proposal.correction.originalTotalCents)}</strong>
        {' · '}Edited total <strong>{money(proposal.correction.correctedTotalCents)}</strong></p>
        : <ChargeCorrectionTotals correction={proposal.correction} />}
      {proposal.correction.originalLevyCents != null ? <EditedLines correction={proposal.correction} />
        : <p>Fuel and other levies included {money(proposal.correction.levyCents)}.</p>}
      <p>{!editInPlace ? 'Saving pauses portal payments while the bookkeeper adjusts the invoice in Xero.'
        : proposal.correction.draft ? 'Saving updates the unapproved invoice in Xero.'
          : proposal.correction.creditCents ? `Submitting returns ${money(proposal.correction.creditCents)} to the original Xero credit sources. An admin approves the edit and can then reapply credit separately.`
            : 'Submitting saves the edit for admin re-approval.'}</p>
    </>}
    {error && <p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <button type="button" className={actionClass} disabled={busy} onClick={onClose}>Cancel</button>
      <button type="button" className={proposal ? actionClass : primaryAction} disabled={busy || reason.trim().length < 5}
        onClick={preview}>Preview correction</button>
      {proposal && <button type="button" className={primaryAction} disabled={busy} onClick={save}>
        {editInPlace ? proposal.correction.draft ? 'Save draft invoice' : 'Submit for approval' : 'Save correction'}
      </button>}
    </div>
  </section>;
}

function OverpaymentAmounts({ change }: { change: OverpaymentChange }) {
  const difference = change.targetCents - change.allocatedCents;
  const amounts = [
    { label: 'Credit applied', value: change.allocatedCents },
    { label: 'Credit after change', value: change.targetCents },
    { label: difference < 0 ? 'Return to original overpayment' : 'Use from original overpayment', value: Math.abs(difference) },
    { label: 'Available on original overpayment after change', value: change.availableCents - difference },
    { label: 'Invoice due after change', value: change.dueCents },
  ];
  return <dl className="grid grid-cols-2 gap-3 rounded-lg bg-blue-50 p-3 dark:bg-blue-950/50 sm:grid-cols-3">
    {amounts.map(({ label, value }) => <div key={label}>
      <dt className="text-xs text-gray-600 dark:text-slate-300">{label}</dt>
      <dd className="font-semibold tabular-nums">{money(value)}</dd>
    </div>)}
  </dl>;
}

function FlightApproval({ flight, processing, credit, creditUnconfirmed, balanceVersion, readBalance, onRefreshBalance, onAction, onChanged }: {
  flight: Flight;
  processing: boolean;
  credit: PilotCredit | null;
  creditUnconfirmed: boolean;
  balanceVersion: number;
  readBalance: (id: string, key: string, signal: AbortSignal) => Promise<PrepaidBalance>;
  onRefreshBalance: () => void;
  onAction: (action: string, payload: Record<string, unknown>, success: string) => Promise<boolean>;
  onChanged: () => void;
}) {
  const { capabilities } = useFinancialProviders(false);
  const fieldId = useId();
  const policy = capabilities.flightInvoicePolicy;
  const postingPaused = policy?.postingEnabled === false || policy?.xeroPostingEnabled === false;
  const creditPaused = policy?.creditEnabled === false || policy?.xeroPostingEnabled === false;
  const deliveryPaused = policy?.deliveryEnabled === false || policy?.xeroPostingEnabled === false;
  const stripeAvailable = capabilities.stripe.connected && capabilities.stripe.mode === 'live' && policy?.stripeDeliveryConfigured !== false;
  const sharedVisitor = flight.visitor?.usesSharedContact === true;
  const visitorEmail = flight.visitor?.email;
  const sendStripe = stripeAvailable && (sharedVisitor ? Boolean(visitorEmail) : flight.deliveryPreference === 'stripe_link');
  const [preview, setPreview] = useState<Preview>();
  const [scholarshipAmount, setScholarshipAmount] = useState('');
  const [selectedContact, setSelectedContact] = useState<XeroInvoiceContact>();
  const [choosingContact, setChoosingContact] = useState(false);
  const [rate, setRate] = useState(flight.review?.quote?.rateId ?? '');
  const approvedHourlyRates = flight.review?.quote?.reviewedHourlyRates;
  const [hirePricing, setHirePricing] = useState<HirePricing | null>(approvedHourlyRates ? 'hourly' : null);
  const [soloRate, setSoloRate] = useState(() => dollarInput(approvedHourlyRates?.soloCents));
  const [dualRate, setDualRate] = useState(() => dollarInput(approvedHourlyRates?.dualCents));
  const [override, setOverride] = useState('');
  const [reason, setReason] = useState(approvedHourlyRates ? flight.review?.quote?.reason ?? '' : '');
  const previousNoInvoiceReason = !flight.review?.invoiceId ? flight.review?.reason ?? '' : '';
  const [noInvoiceCategory, setNoInvoiceCategory] = useState(flight.review?.noInvoiceCategory ??
    (previousNoInvoiceReason ? 'Other' : ''));
  const [reopenInvoice, setReopenInvoice] = useState(false);
  const [noInvoiceReason, setNoInvoiceReason] = useState(previousNoInvoiceReason);
  const [checkedExisting, setCheckedExisting] = useState(false);
  const [existingInvoice, setExistingInvoice] = useState('');
  const [keepPrepaidRate, setKeepPrepaidRate] = useState(false);
  const [prepaidOverrideReason, setPrepaidOverrideReason] = useState('');
  const [correctionDocument, setCorrectionDocument] = useState('');
  const [showChargeEditor, setShowChargeEditor] = useState(false);
  const [voidMode, setVoidMode] = useState<'contact' | 'void' | null>(null);
  const [showAllocation, setShowAllocation] = useState(false);
  const [allocationAmount, setAllocationAmount] = useState('');
  const [sharingCharge, setSharingCharge] = useState(false);
  const [allocationReason, setAllocationReason] = useState('');
  const [overpaymentPreview, setOverpaymentPreview] = useState<OverpaymentPreview>();
  const [balance, setBalance] = useState<PrepaidBalance>();
  const [balanceUnavailable, setBalanceUnavailable] = useState(false);
  const [creditRequested, setCreditRequested] = useState(false);
  const [checkingDetails, setCheckingDetails] = useState(false);
  const busy = processing || checkingDetails;
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const status = flight.review?.status;
  const invoiceEdit = flight.review?.invoiceEdit;
  useEffect(() => {
    if (invoiceEdit) setShowChargeEditor(false);
  }, [invoiceEdit]);
  const savedChargeCorrection = flight.review?.chargeCorrection;
  const replacement = flight.review?.replacement;
  const replacing = Boolean(replacement);
  const overpaymentOperation = flight.review?.overpaymentOperation;
  const canPreviewOverpayment = Boolean(flight.review?.canPreviewOverpayment && !preview?.staleChargeCorrection);
  const excluded = status === 'excluded';
  const editable = !showChargeEditor &&
    (!status || (excluded && reopenInvoice) || (status === 'correction_required' && !savedChargeCorrection && !overpaymentOperation));
  const canRecordNoInvoice = flight.canRecordNoInvoice &&
    (!status || excluded || (status === 'correction_required' && !flight.review?.invoiceId));
  const initialContactId = !status || status === 'excluded' ? selectedContact?.contactId : undefined;
  const showContactPicker = editable && preview?.canSelectPayer && (choosingContact || preview.needsXeroContact);
  const canEditCharge = Boolean(flight.review?.invoiceId && !flight.review.creditReviewRequired &&
    !flight.review.quote?.bookingChangeRequiresReview && preview &&
    !preview.approvedSplit && !preview.staleChargeCorrection && !overpaymentOperation &&
    (status === 'invoiced' || savedChargeCorrection || preview.canEditAfterEndTimeChange || (status === 'correction_required' &&
      ['DRAFT', 'SUBMITTED'].includes(flight.review.invoiceStatus ?? ''))));
  const correctionHourlyHours = flight.review?.quote?.reviewedHireCents == null &&
    preview?.options.some(option => option.id === flight.review?.quote?.rateId && option.chargeType === 'tach')
    ? preview.hourlyHireHours : undefined;
  const allocationCents = flight.review?.prepaidAllocationCents ?? 0;
  const allocationDue = flight.review?.amountDueCents;
  const canAllocateCredit = !creditUnconfirmed && allocationCents > 0 && allocationDue != null && allocationDue > 0 && !overpaymentOperation;
  const invoiceMode = flight.review?.quote?.mode;
  const quote = preview?.quote;
  const correctionDifference = quote ? quote.totalCents - (flight.review?.approvedTotalCents ?? 0) : 0;
  const replacementRequired = flight.review?.invoiceStatus === 'VOIDED';
  const canEnterAdjustmentNumber = replacementRequired || correctionDifference !== 0;
  const canCheckCredit = editable && !flight.hold && !flight.review?.invoiceNumber && !sharedVisitor &&
    !initialContactId && !preview?.needsXeroContact;
  const showBalance = !replacing && (
    (canAllocateCredit && (creditRequested || invoiceMode === 'prepaid' || invoiceMode === 'payg')) ||
    (canCheckCredit && (creditRequested || quote?.mode === 'prepaid'))
  );
  const key = balanceKey(flight);
  const allocationContact = flight.review?.quote?.contactId;
  const allocationBalance = balance?.contactId && balance.contactId === allocationContact ? balance : null;
  const availableNotes = allocationBalance?.creditNoteCents ?? 0;
  const availablePrepaid = allocationBalance ? allocationBalance.availableCents - availableNotes : null;
  const checkingBalance = !balance && !balanceUnavailable;
  const ready = Boolean(preview?.quote && preview.fingerprint);
  const accountingIssue = preview?.accounting && 'issue' in preview.accounting ? preview.accounting.issue : '';
  const prepaidRequired = quote?.mode === 'prepaid' ? quote.prepaidRequiredCents ?? quote.totalCents : null;
  const allowsPartialCredit = flight.review?.allowsPartialCredit ?? (invoiceMode === 'payg');
  const payerBalance = initialContactId ? preview?.payerBalance : balance;
  const quotedBalance = payerBalance && payerBalance.contactId === quote?.contactId ? payerBalance.availableCents : null;
  const prepaidShortfall = prepaidRequired === null || quotedBalance === null || !Number.isSafeInteger(quotedBalance) || quotedBalance < 0
    ? null : Math.max(prepaidRequired - quotedBalance, 0);
  const showPrepaidOverride = ready && editable && !existingInvoice && !sharingCharge && prepaidShortfall !== null && prepaidShortfall > 0;
  const requestedOverrideReason = showPrepaidOverride && keepPrepaidRate ? prepaidOverrideReason.trim() : '';
  const prepaidApprovalBlocked = prepaidRequired !== null && !existingInvoice &&
    (prepaidShortfall === null || (prepaidShortfall > 0 && requestedOverrideReason.length < 5));
  const resetPrepaidOverride = () => {
    setKeepPrepaidRate(false);
    setPrepaidOverrideReason('');
  };
  const refreshBalance = () => {
    resetPrepaidOverride();
    setBalance(undefined);
    setBalanceUnavailable(false);
    onRefreshBalance();
  };
  const selectedRate = preview?.options.find(option => option.id === rate);
  const requiresReviewedHire = (selectedRate?.requiresReviewedHire ?? preview?.requiresReviewedHire) === true;
  const hourlyHours = preview?.hourlyHireHours;
  const hourlyAvailable = Boolean(!preview?.approvedSplit && selectedRate?.chargeType === 'tach' &&
    hourlyHours && (hourlyHours.solo > 0 || hourlyHours.dual > 0));
  const defaultPricing = requiresReviewedHire ? 'total' : 'aircraft';
  const pricing = (hirePricing === 'hourly' && !hourlyAvailable) || (hirePricing === 'aircraft' && requiresReviewedHire)
    ? defaultPricing : hirePricing ?? defaultPricing;
  const requiresReason = !preview?.approvedSplit && pricing !== 'aircraft' && !(preview?.hold || flight.hold);
  const resetPreview = (reloadRates = false) => {
    resetPrepaidOverride();
    setCorrectionDocument('');
    setSharingCharge(false);
    setPreview(value => value && {
      options: reloadRates ? [] : value.options,
      canSelectPayer: value.canSelectPayer, needsXeroContact: value.needsXeroContact, flightDate: value.flightDate, hold: value.hold,
      approvedSplit: value.approvedSplit, requiresReviewedHire: value.requiresReviewedHire, hourlyHireHours: value.hourlyHireHours,
      staleChargeCorrection: value.staleChargeCorrection,
      canEditAfterEndTimeChange: value.canEditAfterEndTimeChange,
    });
    setCheckedExisting(false);
    setExistingInvoice('');
    setError('');
  };

  const selectContact = (contact?: XeroInvoiceContact) => {
    if (contact?.contactId === selectedContact?.contactId) return;
    setSelectedContact(contact);
    resetPreview(true);
  };

  useEffect(() => {
    if (replacing || (excluded && !reopenInvoice)) return;
    let active = true;
    request<Preview>('preview-manual-flight-invoice', { flightId: flight.id, contactId: initialContactId })
      .then(result => {
        if (!active) return;
        setPreview(result);
        const proposedId = flight.suggestedRate?.id;
        if (!flight.review?.quote?.rateId && !result.hold) {
          setRate(current => {
            if (result.options.some(option => option.id === current)) return current;
            if (proposedId && result.options.some(option => option.id === proposedId)) return proposedId;
            return sharedVisitor && result.options.length === 1 ? result.options[0].id : '';
          });
        }
      })
      .catch(error => { if (active) setError(message(error)); });
    return () => { active = false; };
  }, [flight.id, flight.review?.quote?.rateId, flight.suggestedRate?.id, sharedVisitor, replacing, initialContactId, excluded, reopenInvoice]);

  useEffect(() => {
    if (!showBalance) return;
    const controller = new AbortController();
    setBalance(undefined);
    setBalanceUnavailable(false);
    readBalance(flight.id, key, controller.signal)
      .then(result => { if (!controller.signal.aborted) setBalance(result); })
      .catch(() => { if (!controller.signal.aborted) setBalanceUnavailable(true); });
    return () => controller.abort();
  }, [flight.id, key, showBalance, balanceVersion, readBalance]);

  const run = async (operation: () => Promise<void>) => {
    setCheckingDetails(true);
    setError('');
    setFeedback('');
    try { await operation(); } catch (error) { setError(message(error)); } finally { setCheckingDetails(false); }
  };
  const amountFields = () => {
    let reviewedHireCents: number | undefined;
    let reviewedHourlyRates: ReviewedHourlyRates | undefined;
    if (!preview?.approvedSplit && pricing === 'total') {
      reviewedHireCents = readCents(override, 'hire amount');
      if (!reviewedHireCents) throw new Error('Enter the actual hire amount including GST, greater than zero.');
    }
    if (!preview?.approvedSplit && pricing === 'hourly' && hourlyHours) {
      const soloCents = hourlyHours.solo > 0 ? readCents(soloRate, 'solo hourly rate') : undefined;
      const dualCents = hourlyHours.dual > 0 ? readCents(dualRate, 'dual hourly rate') : undefined;
      if (soloCents === undefined && dualCents === undefined) throw new Error('Enter a custom hourly rate.');
      if (requiresReviewedHire && ((hourlyHours.solo > 0 && soloCents === undefined) ||
          (hourlyHours.dual > 0 && dualCents === undefined))) {
        throw new Error('Enter the original hourly rate for each part of this flight.');
      }
      reviewedHourlyRates = { soloCents, dualCents };
    }
    if (requiresReason && reason.trim().length < 5) throw new Error('Enter the source or reason for the custom hire price.');
    const scholarshipCents = !flight.review?.invoiceId && !preview?.approvedSplit
      ? readCents(scholarshipAmount, 'scholarship contribution') : undefined;
    return { flightId: flight.id, contactId: initialContactId, rateId: rate, reviewedHireCents, reviewedHourlyRates, reason, scholarshipCents };
  };
  const change = (action: string, payload: Record<string, unknown>, success: string) => void run(async () => {
    if (!await onAction(action, payload, success)) {
      if (action === 'resolve-manual-flight-invoice-correction' && savedChargeCorrection) {
        const latest = await request<Preview>('preview-manual-flight-invoice', { flightId: flight.id }).catch(() => undefined);
        if (latest?.staleChargeCorrection) setPreview(latest);
      }
      return;
    }
    if (action === 'exclude-manual-flight-invoice') {
      setReopenInvoice(false);
      setChoosingContact(false);
      setSelectedContact(undefined);
    }
    setVoidMode(null);
    setOverpaymentPreview(undefined);
    setShowAllocation(false);
    resetPreview();
    if (action === 'discard-stale-issued-flight-correction') {
      setPreview(current => current && { ...current, staleChargeCorrection: false });
    }
  });

  const overpaymentInput = () => savedChargeCorrection ? {} : {
    targetCents: readCents(allocationAmount, 'amount of prepaid credit'),
    reason: allocationReason,
  };
  const checkOverpayment = () => void run(async () => {
    setOverpaymentPreview(undefined);
    const input = overpaymentInput();
    if (!savedChargeCorrection && input.targetCents === undefined) throw new Error('Enter the amount of prepaid credit to leave on this invoice.');
    setOverpaymentPreview(await request<OverpaymentPreview>('preview-flight-overpayment', { flightId: flight.id, ...input }));
  });
  const applyOverpayment = () => change('apply-flight-overpayment',
    { ...overpaymentInput(), fingerprint: overpaymentPreview?.fingerprint }, 'Verified the updated invoice and prepaid credit in Xero.');

  if (replacement && flight.review?.invoiceId) return (
    <div className="space-y-3 rounded-b-xl border-t border-blue-100 bg-gray-50/80 p-4 dark:border-blue-900/70 dark:bg-slate-800/40">
      <FlightObservations observations={flight.observations} />
      <FlightInvoiceReplacement flightId={flight.id} invoiceId={flight.review.invoiceId} replacement={replacement}
        busy={busy} postingPaused={postingPaused} request={request} change={change} />
      {flight.review.lastError && <p className="text-amber-800 dark:text-amber-200">{flight.review.lastError}</p>}
      {error && <p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
    </div>
  );

  const canVoid = flight.review?.canVoid ?? Boolean(flight.review?.invoiceId && preview && !preview.approvedSplit &&
    !flight.visitor && !savedChargeCorrection && !overpaymentOperation && !flight.review.creditReviewRequired &&
    !flight.review.quote?.hasAdjustments && ['invoiced', 'correction_required'].includes(status || '') &&
    flight.review.invoiceStatus === 'AUTHORISED' && (flight.review.amountDueCents ?? 0) > 0 &&
    flight.review.amountDueCents === flight.review.approvedTotalCents);

  const voidControl = canVoid && flight.review?.invoiceId && flight.review?.invoiceNumber && !showAllocation && (
    <VoidFlightInvoice mode={voidMode} onChangeMode={setVoidMode} invoiceId={flight.review.invoiceId}
      invoiceNumber={flight.review.invoiceNumber} busy={busy || postingPaused} change={change} />
  );
  if (invoiceEdit && savedChargeCorrection) return <section aria-label="Pending invoice edit"
    className="space-y-3 rounded-b-xl border-t border-blue-100 bg-gray-50/80 p-3 dark:border-blue-900/70 dark:bg-slate-800/40 sm:p-4">
    <h3 className="font-semibold">{invoiceEdit.phase === 'awaiting_approval' ? 'Invoice edit awaiting approval' : 'Invoice edit in progress'}</h3>
    <p>{flight.review?.invoiceNumber} · Original total {money(savedChargeCorrection.originalTotalCents)} · Edited total {money(savedChargeCorrection.correctedTotalCents)}</p>
    <EditedLines correction={savedChargeCorrection} />
    <p>{savedChargeCorrection.reason}</p>
    {invoiceEdit.creditCents > 0 && <p>{money(invoiceEdit.releasedCents)} of {money(invoiceEdit.creditCents)} returned to the original Xero credit sources.</p>}
    {invoiceEdit.phase === 'awaiting_approval'
      ? <div className="flex flex-wrap gap-2">
        <button type="button" className={primaryAction} disabled={busy || postingPaused}
          onClick={() => change('approve-flight-invoice-edit', {}, 'Approved the edited invoice in Xero.')}>Approve edited invoice</button>
        {invoiceEdit.creditCents === 0 && <button type="button" className={actionClass} disabled={busy}
          onClick={() => change('cancel-flight-invoice-edit', {}, 'Cancelled the unapplied edit.')}>Cancel edit</button>}
      </div>
      : <button type="button" className={primaryAction} disabled={busy || (invoiceEdit.phase === 'releasing' ? creditPaused : postingPaused)}
        onClick={() => change('resume-flight-invoice-edit', {}, 'Verified the saved invoice edit.')}>Resume invoice edit</button>}
    {flight.review?.lastError && <p role="status">{flight.review.lastError}</p>}
    {error && <p role="alert">{error}</p>}
  </section>;

  const topup = flight.topup ?? preview?.topup;
  const adjustmentNumberInput = <input value={correctionDocument} className={field} disabled={busy} maxLength={255}
    onChange={e => setCorrectionDocument(e.target.value)} />;
  const confirmingVoid = Boolean(voidMode && voidControl);
  return <>
  {confirmingVoid && <div className="space-y-3 p-3">
    {voidControl}
    {error && <p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
  </div>}
  <div hidden={confirmingVoid} className="space-y-4 rounded-b-xl border-t border-blue-100 bg-gray-50/80 p-3 dark:border-blue-900/70 dark:bg-slate-800/40 sm:p-4">
    <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
      <div className="min-w-0 space-y-1">
        <h3 className="font-semibold">Invoice review</h3>
        <p>{flight.hours} h total · {flight.dualHours ?? 0} dual · {flight.soloHours ?? 0} solo{flight.instructor && ` · ${flight.instructor}`}</p>
        {flight.review?.invoiceNumber && <p className="break-words">
          {flight.review.invoiceId ? <a className="font-semibold text-blue-800 underline dark:text-blue-200" target="_blank" rel="noreferrer"
            href={`https://go.xero.com/AccountsReceivable/View.aspx?InvoiceID=${encodeURIComponent(flight.review.invoiceId)}`}>
            Xero {flight.review.invoiceNumber}
          </a> : `Xero ${flight.review.invoiceNumber}`}
        </p>}
      </div>
      {flight.review?.invoiceNumber && <dl className="flex flex-wrap gap-x-5 gap-y-2 tabular-nums sm:text-right">
        <div><dt className="text-xs text-slate-600 dark:text-slate-300">Approved total</dt>
          <dd className="font-semibold">{money(flight.review.approvedTotalCents)}</dd></div>
        <div><dt className="text-xs text-slate-600 dark:text-slate-300">Balance due</dt>
          <dd className="font-semibold">{money(flight.review.amountDueCents)}</dd></div>
        <div title={credit ? lastBalanceCheck(credit.checkedAt) : undefined}>
          <dt className="text-xs text-slate-600 dark:text-slate-300">Prepaid credit</dt>
          <dd className="font-semibold">{money(credit?.prepaidCents)}</dd>
        </div>
      </dl>}
    </div>
    <FlightObservations observations={flight.observations} />
    {flight.review?.quote?.bookingChangeRequiresReview && <p>The linked booking changed. Check the logged flight and charge before confirming the invoice.</p>}
    {topup && <TopupReport topup={topup} />}
    {flight.review?.quote?.prepaidOverride && <div className="rounded-lg border border-blue-200 p-3 dark:border-blue-900">
      <p className="font-semibold">Pre-Paid rate kept by admin</p>
      <p>At approval, {money(flight.review.quote.prepaidOverride.availableCents)} of {money(flight.review.quote.prepaidOverride.requiredCents)} was available in Xero.</p>
      <p className="whitespace-pre-wrap break-words">{flight.review.quote.prepaidOverride.reason}</p>
    </div>}
    {excluded ? <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
      <strong>{flight.review?.noInvoiceCategory || 'No invoice'}</strong>{flight.review?.reason && ` · ${flight.review.reason}`}
    </p> : (preview?.hold || flight.hold) && <p>{preview?.hold || flight.hold}</p>}
    {excluded && !reopenInvoice && !(preview?.hold || flight.hold) && <button type="button" className={actionClass}
      disabled={busy} onClick={() => setReopenInvoice(true)}>Review for invoicing</button>}
    {canRecordNoInvoice && <details className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
      <summary className="cursor-pointer font-semibold">{status === 'excluded' ? 'Change no-invoice reason' : 'Mark as no invoice'}</summary>
      <div className="mt-3 space-y-3">
        <div className="space-y-1">
          <label htmlFor={`${fieldId}-no-invoice-category`}>Category</label>
          <select id={`${fieldId}-no-invoice-category`} value={noInvoiceCategory} className={field} disabled={busy}
            onChange={e => setNoInvoiceCategory(e.target.value)}>
            <option value="">Choose a category</option>
            <option>Maintenance</option>
            <option>BFC Ops</option>
            <option>Complimentary</option>
            <option>Other</option>
          </select>
        </div>
        <label className="block space-y-1">
          <span>{noInvoiceCategory === 'Other' ? 'Reason' : 'Note (optional)'}</span>
          <textarea rows={2} value={noInvoiceReason} className={field} disabled={busy}
            maxLength={noInvoiceCategory && noInvoiceCategory !== 'Other' ? 499 - noInvoiceCategory.length : 500}
            onChange={e => setNoInvoiceReason(e.target.value)} />
        </label>
        <button type="button" className={actionClass} disabled={busy || !noInvoiceCategory ||
          (noInvoiceCategory === 'Other' && noInvoiceReason.trim().length < 5) ||
          (noInvoiceCategory !== 'Other' && noInvoiceCategory.length + noInvoiceReason.trim().length >= 500)}
          onClick={() => change('exclude-manual-flight-invoice', {
            category: noInvoiceCategory === 'Other' ? undefined : noInvoiceCategory, reason: noInvoiceReason,
          }, 'Saved as no invoice.')}>Save as no invoice</button>
      </div>
    </details>}
    {sharedVisitor && (!excluded || reopenInvoice) && !initialContactId && !(preview?.hold || flight.hold) && <div className="space-y-1 rounded-xl border border-blue-200 bg-white p-3 dark:border-blue-900 dark:bg-slate-900">
      <p><strong>{flight.payer}</strong> · One-off visitor PAYG</p>
      <p>Xero contact BFC Visitor Flights. The invoice reference identifies this visitor and aircraft.</p>
      {flight.review?.quote?.visitorReference && <p className="break-words"><strong>{flight.review.quote.visitorReference}</strong></p>}
      {flight.visitor?.paymentNeedsReview && <p className="font-semibold text-amber-800 dark:text-amber-200">
        Reconcile the collected Stripe payment against Xero invoice {flight.visitor.paymentNeedsReview}.
      </p>}
      {flight.review?.invoiceNumber && (flight.review.amountDueCents ?? 0) > 0 && !flight.visitor?.paymentNeedsReview && <p>
        {flight.review.deliveryStatus ? 'Check Stripe and Xero before accepting another payment.' : `For clubhouse EFTPOS, match the receipt in Xero to ${flight.review.invoiceNumber}.`}
      </p>}
      {preview && !preview.options.length && !flight.review?.invoiceNumber && <p>No eligible rate is configured for this visitor flight.</p>}
    </div>}
    {editable && preview?.canSelectPayer && !showContactPicker && <button type="button" className={actionClass} disabled={busy}
      onClick={() => { resetPreview(); setChoosingContact(true); }}>Choose another Xero contact</button>}
    {showContactPicker && <section aria-label="Xero billing contact" className="space-y-3 rounded-xl border border-blue-200 bg-white p-3 dark:border-blue-900 dark:bg-slate-900">
      <p>Choose who to invoice for <strong>{flight.payer}</strong>’s flight. This applies to this invoice only.</p>
      <XeroInvoiceContactPicker request={request} contact={selectedContact} onSelect={selectContact} disabled={busy} />
      {!preview?.needsXeroContact && <button type="button" className={actionClass} disabled={busy}
        onClick={() => { selectContact(); setChoosingContact(false); }}>Use default Xero contact</button>}
    </section>}
    {(canAllocateCredit || (canCheckCredit && preview)) && !showBalance && !replacing &&
      <button type="button" className={actionClass} disabled={busy} onClick={() => setCreditRequested(true)}>
        {canAllocateCredit ? 'Review account credit' : 'Check Xero credit'}
      </button>}
    {showBalance && (!canAllocateCredit || !allocationBalance) && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-white p-3 dark:border-blue-900 dark:bg-slate-900">
      <div role="status">
        <p className="font-semibold">Available Xero credit</p>
        {balance?.checkedAt && <p className="text-xs">{lastBalanceCheck(balance.checkedAt)}</p>}
        <p className="mt-1 text-gray-700 dark:text-slate-200">{checkingBalance ? 'Checking Xero…'
          : balanceUnavailable ? 'Could not verify credit in Xero.'
            : balance?.availableCents == null ? canAllocateCredit ? 'Could not verify the invoice’s Xero contact.'
              : 'No active Xero contact linked to this payer.'
              : <><strong>{money(balance.availableCents)}</strong> in Xero</>}</p>
        {balance?.availableCents != null && (balance.creditNoteCents ?? 0) > 0 && <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          Prepaid funds {money(balance.availableCents - (balance.creditNoteCents ?? 0))} · Credit notes {money(balance.creditNoteCents)}
        </p>}
      </div>
      <button type="button" className={actionClass} disabled={checkingBalance || busy} onClick={refreshBalance}>
        <RefreshCw className="h-4 w-4" aria-hidden="true" /> Refresh credit
      </button>
    </div>}
    {flight.review?.lastError && <p className="text-amber-800 dark:text-amber-200">{flight.review.lastError}</p>}
    {editable && postingPaused && <p className="text-sm text-amber-800 dark:text-amber-200">
      New flight invoices are paused. <Link to="/settings?tab=integrations" className="font-semibold underline">View Xero controls</Link>
    </p>}
    {flight.review?.replacedInvoices?.length ? (
      <p className="text-sm">Replaces {flight.review.replacedInvoices.map(({ id, number }, index) => (
        <span key={id}>{index > 0 && ', '}<a className="font-semibold underline" target="_blank" rel="noreferrer"
          href={`https://go.xero.com/AccountsReceivable/View.aspx?InvoiceID=${encodeURIComponent(id)}`}>{number}</a></span>
      ))}</p>
    ) : null}
    {Boolean(flight.review?.quote?.scholarshipCents) && <p>Scholarship contribution {money(flight.review?.quote?.scholarshipCents)}</p>}
    {flight.review?.quote?.alternatePayer && <p className="text-sm">
      Xero contact <strong>{flight.review.quote.contactName || 'Selected payer'}</strong>
    </p>}
    {status === 'issuing' && <button className={actionClass} disabled={busy} onClick={() => change('retry-manual-flight-invoice', {}, 'Checked the approved invoice in Xero.')}>Recover approved invoice</button>}
    {flight.review?.invoiceNumber && !overpaymentOperation && <div className="flex flex-wrap gap-2">
      <button className={actionClass} disabled={busy} onClick={() => change('refresh-manual-flight-invoice', {}, 'Xero status refreshed.')}>Refresh from Xero</button>
      {canEditCharge && !showChargeEditor && <button type="button" className={actionClass} disabled={busy}
        onClick={() => { setOverpaymentPreview(undefined); setShowAllocation(false); setShowChargeEditor(true); }}>{savedChargeCorrection ? 'Edit proposed charge' : 'Edit invoice'}</button>}

      {status === 'invoiced' && !creditUnconfirmed && canPreviewOverpayment && !showAllocation && !showChargeEditor &&
        <button type="button" className={actionClass} disabled={busy} onClick={() => {
          setAllocationAmount(dollarInput(Math.max(0, (flight.review?.approvedTotalCents ?? 0) - (flight.review?.amountDueCents ?? 0))));
          setShowAllocation(true);
        }}>Change prepaid allocation</button>}
    </div>}
    {!confirmingVoid && voidControl}
    {preview?.canEditAfterEndTimeChange && canEditCharge && !showChargeEditor &&
      <p>The logged end time changed. Use <strong>Edit invoice</strong> to submit a revised charge on the existing invoice.</p>}
    {showChargeEditor && canEditCharge && <IssuedChargeEditor flightId={flight.id} hours={correctionHourlyHours}
      original={flight.review?.quote} trialRates={preview?.options.filter(option => option.trialEdit) ?? []}
      onClose={() => setShowChargeEditor(false)} onSubmitEdit={async (payload, success) => {
        if (await onAction('submit-flight-invoice-edit', payload, success)) {
          setShowChargeEditor(false);
          resetPreview();
        }
      }} onSaved={() => {
        setShowChargeEditor(false);
        resetPreview();
        setFeedback('Saved the invoice edit.');
        onChanged();
      }} />}
    {overpaymentOperation && <section className="space-y-3 rounded-xl border border-blue-200 bg-white p-3 dark:border-blue-900 dark:bg-slate-900 sm:p-4">
      <h4 className="font-semibold">Approved prepaid correction</h4>
      <p>Resume to verify any changes already made in Xero and complete the approved correction.</p>
      <OverpaymentAmounts change={overpaymentOperation} />
      <div className="flex flex-wrap gap-2">
        <button type="button" className={primaryAction} disabled={busy || creditPaused || (Boolean(savedChargeCorrection) && postingPaused)}
          onClick={() => change('resume-flight-overpayment', {}, 'Verified the updated invoice and prepaid credit in Xero.')}>Resume prepaid correction</button>
        {overpaymentOperation.canCancel && <button type="button" className={actionClass} disabled={busy}
          onClick={() => change('cancel-flight-overpayment', {}, 'Cancelled the prepaid correction before any Xero change.')}>Cancel unapplied correction</button>}
      </div>
    </section>}
    {showAllocation && status === 'invoiced' && !showChargeEditor && <section className="space-y-3 rounded-xl border border-blue-200 bg-white p-3 dark:border-blue-900 dark:bg-slate-900 sm:p-4">
      <h4 className="font-semibold">Change prepaid allocation</h4>
      <p>Set how much of this invoice is paid from the original overpayment. The invoice total stays the same.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>Prepaid credit to leave on invoice
          <input inputMode="decimal" className={field} value={allocationAmount} disabled={busy}
            onChange={event => { setAllocationAmount(event.target.value); setOverpaymentPreview(undefined); }} />
        </label>
        <label>Reason
          <input className={field} value={allocationReason} disabled={busy} maxLength={500}
            onChange={event => { setAllocationReason(event.target.value); setOverpaymentPreview(undefined); }} />
        </label>
      </div>
      {overpaymentPreview && <OverpaymentAmounts change={overpaymentPreview} />}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={actionClass} disabled={busy}
          onClick={() => { setShowAllocation(false); setOverpaymentPreview(undefined); }}>Cancel</button>
        <button type="button" className={actionClass} disabled={busy || allocationReason.trim().length < 5}
          onClick={checkOverpayment}>Preview Xero allocation</button>
        {overpaymentPreview && <button type="button" className={primaryAction} disabled={busy || creditPaused}
          onClick={applyOverpayment}>Approve allocation change</button>}
      </div>
    </section>}
    {savedChargeCorrection && !showChargeEditor && !overpaymentOperation && <section className="space-y-3 rounded-xl border border-blue-200 bg-white p-3 dark:border-blue-900 dark:bg-slate-900 sm:p-4">
      <h4 className="font-semibold">Saved charge correction</h4>
      <ChargeCorrectionTotals correction={savedChargeCorrection} />
      <p>Reason for correction · {savedChargeCorrection.reason}</p>
      {preview?.staleChargeCorrection ? <>
        <p>The logged details changed after this proposal was saved. Check any adjustment already made in Xero before reviewing the revised flight.</p>
        <button type="button" className={actionClass} disabled={busy}
          onClick={() => change('discard-stale-issued-flight-correction', {}, 'Discarded the stale proposal. Preview the updated flight charge.')}>
          Discard stale proposal
        </button>
      </> : <>
        {canPreviewOverpayment && <div className="space-y-3">
          <p>{savedChargeCorrection.differenceCents < 0
            ? 'Create a Xero credit note and return the difference to the original overpayment.'
            : 'Create an additional Xero invoice and pay the difference from the original overpayment.'}</p>
          {overpaymentPreview && <OverpaymentAmounts change={overpaymentPreview} />}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={actionClass} disabled={busy} onClick={checkOverpayment}>Check original overpayment</button>
            {overpaymentPreview && <button type="button" className={primaryAction} disabled={busy || creditPaused || postingPaused}
              onClick={applyOverpayment}>Approve prepaid correction</button>}
          </div>
          {(creditPaused || postingPaused) && <p>Enable Xero flight invoice posting and prepaid allocations in Integrations to apply this correction.</p>}
        </div>}
        <details className="space-y-2">
          <summary className="cursor-pointer font-medium">Record a correction completed in Xero</summary>
          <p>Ask the bookkeeper to reference {flight.review?.invoiceNumber} on the {savedChargeCorrection.differenceCents < 0
            ? 'Xero credit note' : 'additional Xero invoice'} for {money(Math.abs(savedChargeCorrection.differenceCents))}.</p>
          <label>{savedChargeCorrection.differenceCents < 0 ? 'Xero credit note number' : 'Additional Xero invoice number'}
            {adjustmentNumberInput}
          </label>
          <button type="button" className={primaryAction} disabled={!preview || busy || !correctionDocument.trim()}
            onClick={() => change('resolve-manual-flight-invoice-correction', { adjustmentReference: correctionDocument.trim() },
              'Verified the correction in Xero.')}>Confirm Xero correction</button>
        </details>
      </>}
    </section>}
    {status === 'invoiced' && !creditUnconfirmed && !deliveryPaused && flight.review?.quote?.mode === 'payg' && !flight.review.quote.alternatePayer && !flight.review.creditReviewRequired && (flight.review.amountDueCents ?? 0) > 0 && (
      flight.review.deliveryStatus === 'sent' ? <p>{flight.review.deliveryMode === 'stripe_link' ? 'Stripe payment link emailed.' : 'Xero invoice emailed.'}</p>
        : flight.review.deliveryStatus ? <p>Check the previous email attempt before sending again.</p>
          : <div className="flex flex-wrap gap-2">
            {sendStripe && <button className={`${actionClass} min-w-0 break-words text-left [overflow-wrap:anywhere]`} disabled={busy}
              onClick={() => change('deliver-manual-flight-invoice', { mode: 'stripe_link', ...(sharedVisitor && { expectedEmail: visitorEmail }) },
                'Stripe payment link emailed.')}><span>Email Stripe payment link{sharedVisitor && ` to ${visitorEmail}`}</span></button>}
            {sharedVisitor ? !sendStripe && <p>{stripeAvailable ? 'Add the visitor’s email to the booking to send a payment link.'
              : 'Online payment links require a live Stripe connection.'}</p> :
              <button className={actionClass} disabled={busy}
                onClick={() => change('deliver-manual-flight-invoice', { mode: 'xero_email' }, 'Xero invoice emailed.')}>Email Xero invoice</button>}
          </div>
    )}
    {canAllocateCredit && !showChargeEditor && !showAllocation && availablePrepaid != null && allocationDue != null &&
      <div className="space-y-2">
        {creditPaused && <p>Flight credit allocation is paused in Xero settings.</p>}
        {allocationBalance?.checkedAt && <p className="text-xs">{lastBalanceCheck(allocationBalance.checkedAt)} · Rechecked before applying credit</p>}
        <InvoiceCreditReview key={`${key}-${allocationDue}-${balanceVersion}`}
          balance={{ dueCents: allocationDue, prepaidCents: availablePrepaid, noteCents: availableNotes }}
          maxCents={allocationCents} requireFull={!allowsPartialCredit} allowNotes busy={busy || creditPaused}
          onApply={({ expectedCents, amountCents, creditNoteCents }) =>
            change('apply-manual-flight-credit', {
              expectedDueCents: expectedCents, amountCents, creditNoteCents, prepaidCents: amountCents - creditNoteCents,
            }, 'Applied account credit in Xero.')} />
        <button type="button" className={actionClass} disabled={checkingBalance || busy} onClick={refreshBalance}>
          <RefreshCw className="h-4 w-4" aria-hidden="true" /> Refresh credit
        </button>
      </div>}
    {(editable || flight.review?.creditReviewRequired) && <div className="grid gap-3 sm:grid-cols-2">
      {editable && !(preview?.hold || flight.hold) && <>
        {requiresReviewedHire && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100 sm:col-span-2">
          There is no saved hire price for this flight. Enter the original hourly rates or hire total for the date flown.
        </p>}
        <div>
          <label htmlFor={`${fieldId}-rate`}>{flight.privateInstruction ? 'Instruction rate' : 'Flight rate'}</label>
          <select id={`${fieldId}-rate`} value={rate} className={field} disabled={busy || !preview}
            onChange={event => { setRate(event.target.value); resetPreview(); }}>
            <option value="">Select the rate agreed for the flight</option>
            {preview?.options.map(option => <option key={option.id} value={option.id}>
              {option.label}{flight.privateInstruction && option.dualRate ? ` · ${currency.format(option.dualRate)}/h` : ''}
            </option>)}
          </select>
        </div>
        {preview && !preview.approvedSplit && !flight.review?.invoiceId && <label className="space-y-1">
          <span>Scholarship contribution (optional)</span>
          <input value={scholarshipAmount} inputMode="decimal" placeholder="0.00" disabled={busy} className={field}
            onChange={event => { setScholarshipAmount(event.target.value); resetPreview(); }} />
        </label>}
        {preview && !preview.approvedSplit && <div>
          <label htmlFor={`${fieldId}-hire-pricing`}>{flight.privateInstruction ? 'Instruction pricing' : 'Hire pricing'}</label>
          <select id={`${fieldId}-hire-pricing`} className={field} value={pricing} disabled={busy}
            onChange={event => { setHirePricing(event.target.value as HirePricing); resetPreview(); }}>
            {!requiresReviewedHire && <option value="aircraft">{flight.privateInstruction ? 'Use configured instruction rate' : 'Use aircraft rates'}</option>}
            {hourlyAvailable && <option value="hourly">Custom hourly rates</option>}
            <option value="total">Custom hire total</option>
          </select>
        </div>}
        {!preview?.approvedSplit && pricing === 'total' && <label className="sm:col-span-2">Reviewed hire amount incl. GST
          <input value={override} inputMode="decimal" aria-required="true" disabled={busy} className={field}
            onChange={event => { setOverride(event.target.value); resetPreview(); }} />
        </label>}
        {hourlyAvailable && pricing === 'hourly' && hourlyHours && <>
          <p className="text-xs text-slate-600 dark:text-slate-300 sm:col-span-2">
            Enter hourly hire including GST. {!requiresReviewedHire && 'Blank fields use the aircraft rate. '}Applicable fuel levies are added separately.
          </p>
          {hourlyHours.solo > 0 && <label>Solo rate per hour · {hourlyHours.solo} h
            <input value={soloRate} inputMode="decimal" className={field} disabled={busy} aria-required={requiresReviewedHire}
              placeholder={requiresReviewedHire ? undefined : selectedRate?.soloRate?.toFixed(2)}
              onChange={event => { setSoloRate(event.target.value); resetPreview(); }} />
          </label>}
          {hourlyHours.dual > 0 && <label>Dual rate per hour · {hourlyHours.dual} h
            <input value={dualRate} inputMode="decimal" className={field} disabled={busy} aria-required={requiresReviewedHire}
              placeholder={requiresReviewedHire ? undefined : selectedRate?.dualRate?.toFixed(2)}
              onChange={event => { setDualRate(event.target.value); resetPreview(); }} />
          </label>}
        </>}
      </>}
      <label className="sm:col-span-2">Review reason or source{requiresReason && ' (required)'}
        <input value={reason} aria-required={requiresReason} disabled={busy} className={field} maxLength={500}
          onChange={e => { setReason(e.target.value); resetPreview(); }} />
      </label>
    </div>}
    <div className="flex flex-wrap gap-2">
      {editable && !(preview?.hold || flight.hold) && <button className={primaryAction} disabled={busy || !selectedRate || (showContactPicker && !initialContactId)} onClick={() => void run(async () => {
        resetPrepaidOverride();
        setPreview(await request<Preview>('preview-manual-flight-invoice', amountFields()));
        setCheckedExisting(false);
      })}>Preview charge</button>}
      {flight.review?.creditReviewRequired && <button className={actionClass} disabled={busy || reason.trim().length < 5}
        onClick={() => change('confirm-manual-flight-credit-review', { reason }, 'Recorded the Xero reconciliation.')}>Confirm reviewed in Xero</button>}
    </div>
    {!showChargeEditor && ready && preview?.quote && <div className="space-y-3 rounded-xl border border-blue-200 bg-white p-3 dark:border-blue-900 dark:bg-slate-900 sm:p-4">
      <p><strong>{preview.quote.rateName}</strong> · Flight date {preview.flightDate} · Xero contact {preview.quote.contactName}</p>
      {(preview.quote.visitorReference || preview.quote.alternatePayerReference) && <p className="break-words">
        Invoice reference <strong>{preview.quote.visitorReference ?? preview.quote.alternatePayerReference}</strong>
      </p>}
      {preview.quote.dueDate && !flight.review?.invoiceNumber && !existingInvoice && <p>New invoice due {preview.quote.dueDate}</p>}
      {preview.accounting && ('issue' in preview.accounting
        ? <p role="alert" className="text-amber-800 dark:text-amber-200">{preview.accounting.issue}{' '}
          <Link to={xeroAccountingReviewLink('flight', rate)} className="font-semibold underline">Review Xero settings</Link></p>
        : <p>Xero account {preview.accounting.accountCode} · GST code {preview.accounting.taxType}</p>)}
      {preview.approvedSplit ? <p>Approved member portion · Club-funded {money(preview.quote.clubFundedCents)}</p>
        : preview.quote.hourlyHireBasis && pricing === 'aircraft' ? <p>
          {flight.privateInstruction ? 'Hourly instruction' : 'Hourly hire'} · {flight.hours} h at the {preview.quote.hourlyHireBasis} rate · {currency.format(preview.quote.dualRate)}/h
        </p> : hourlyAvailable && pricing !== 'total' && <p>{preview.quote.reviewedHourlyRates ? 'Reviewed hourly hire' : 'Hourly hire'} · {[
          ...(hourlyHours && hourlyHours.solo > 0 ? [`Solo ${currency.format(preview.quote.soloRate)}/h`] : []),
          ...(hourlyHours && hourlyHours.dual > 0 ? [`Dual ${currency.format(preview.quote.dualRate)}/h`] : []),
        ].join(' · ')}</p>}
      <p>{flight.privateInstruction ? 'Instruction charge' : 'Aircraft hire'} {money(preview.quote.hireCents)}{preview.quote.lines.levies.map(levy =>
        ` · ${levy.name} ${currency.format(levy.quantity * levy.unitAmount)}`)}{preview.quote.scholarshipCents
        ? ` · Scholarship contribution ${money(preview.quote.scholarshipCents)}` : ''} · <strong>{money(preview.quote.totalCents)} incl. GST</strong></p>
      {status === 'correction_required' && flight.review?.invoiceNumber ? <>
        <p>Difference to the approved invoice <strong>{money(correctionDifference)}</strong></p>
        {canEnterAdjustmentNumber ? <label>{replacementRequired ? 'Replacement Xero invoice number'
          : correctionDifference < 0 ? 'Xero credit note number (if issued separately)' : 'Additional Xero invoice number (if issued separately)'}
          {adjustmentNumberInput}
        </label> : <details className="space-y-2">
          <summary className="cursor-pointer font-medium">Original invoice was replaced in Xero</summary>
          <label>Replacement Xero invoice number
            {adjustmentNumberInput}
          </label>
        </details>}
        <button className={actionClass} disabled={busy || !reason.trim() || (replacementRequired && !correctionDocument.trim())}
          onClick={() => change('resolve-manual-flight-invoice-correction', { ...amountFields(), fingerprint: preview.fingerprint,
            ...(correctionDocument.trim() && { adjustmentReference: correctionDocument.trim() }) },
            'Verified the correction in Xero.')}>Confirm Xero correction</button>
      </> : <>
        {Boolean(preview.candidates?.length) && <label>Invoices already in Xero on this date
          <select className={field} value={existingInvoice} onChange={e => { setExistingInvoice(e.target.value); setCheckedExisting(false); resetPrepaidOverride(); }}>
            <option value="">Create a new invoice</option>
            {preview.candidates?.map(invoice => <option key={invoice.id} value={invoice.id}
              disabled={invoice.totalCents !== preview.quote?.totalCents || !['AUTHORISED','PAID'].includes(invoice.status)}>
              {invoice.number} · {money(invoice.totalCents)} · {invoice.status}
            </option>)}
          </select>
        </label>}
        {preview.quote.alternatePayer && quotedBalance !== null && !existingInvoice &&
          <p>Available Xero credit for {preview.quote.contactName} <strong>{money(quotedBalance)}</strong></p>}
        {!sharingCharge && prepaidRequired !== null && !existingInvoice && <p role="status" className={prepaidShortfall === 0
          ? 'text-emerald-800 dark:text-emerald-200' : 'text-amber-800 dark:text-amber-200'}>
          {prepaidShortfall === 0 ? `Credit covers the ${money(prepaidRequired)} Pre-Paid charge.`
            : prepaidShortfall !== null ? `Xero credit is short by ${money(prepaidShortfall)}.`
              : checkingBalance ? 'Verifying credit for this Pre-Paid charge…'
                : payerBalance?.contactId && payerBalance.contactId !== quote?.contactId
                  ? 'The Xero payer changed. Refresh credit before approving.'
                  : 'Verify the available credit before creating a Pre-Paid invoice.'}
        </p>}
        {showPrepaidOverride && <div className="space-y-2 rounded-lg border border-amber-200 p-3 dark:border-amber-900">
          <label className="flex items-start gap-2 font-semibold"><input className="mt-1" type="checkbox" checked={keepPrepaidRate}
            disabled={busy} onChange={e => setKeepPrepaidRate(e.target.checked)} />Keep the Pre-Paid rate</label>
          <p>This creates an unpaid invoice at the Pre-Paid rate. Apply credit once funds are confirmed.</p>
          {keepPrepaidRate && <label className="block">Reason for keeping the Pre-Paid rate
            <input value={prepaidOverrideReason} className={field} maxLength={500} aria-required="true" disabled={busy}
              onChange={e => setPrepaidOverrideReason(e.target.value)} />
          </label>}
        </div>}
        <label className="flex items-start gap-2"><input className="mt-1" type="checkbox" checked={checkedExisting}
          onChange={e => setCheckedExisting(e.target.checked)} />I checked the rate, payer and any existing Xero invoice or receipt for this flight.</label>
        <div className="flex flex-wrap gap-2">
          {!sharingCharge && <button className={primaryAction} disabled={busy || !checkedExisting || prepaidApprovalBlocked || Boolean(accountingIssue) || (!existingInvoice && postingPaused)}
            onClick={() => change('approve-manual-flight-invoice',
            { ...amountFields(), fingerprint: preview.fingerprint, checkedExisting, existingInvoiceId: existingInvoice,
              ...(requestedOverrideReason && { prepaidOverrideReason: requestedOverrideReason }) }, 'Approved and verified the invoice in Xero.')}>
            {existingInvoice ? 'Approve and link existing invoice' : 'Approve and create Xero invoice'}
          </button>}
          {preview.sharePilotId && !existingInvoice &&
            <button type="button" className={actionClass} disabled={busy} aria-expanded={sharingCharge}
              onClick={() => setSharingCharge(value => !value)}>{sharingCharge ? 'Cancel split' : 'Split payment with another member'}</button>}
        </div>
        {sharingCharge && preview.sharePilotId && !existingInvoice && (
          <ExistingFlightShareEditor pilotId={preview.sharePilotId} pilotName={flight.payer} total={preview.quote.totalCents / 100}
            disabled={busy} onSave={(secondPayerId, secondCents) => {
              if (!checkedExisting) {
                setError('Check for any existing Xero invoice or receipt before saving the split.');
                return;
              }
              change('share-manual-flight-charge', { ...amountFields(), fingerprint: preview.fingerprint, checkedExisting, secondPayerId, secondCents },
                'Saved both payer shares for separate invoice approval.');
            }} />
        )}
      </>}
    </div>}
    {checkingDetails && !processing && <p role="status">Checking invoice details…</p>}
    {error && <p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
    {feedback && <p role="status">{feedback}</p>}
  </div>
  </>;
}

function TopupReport({ topup }: { topup: ReportedTopup }) {
  const details = [typeof topup.amount === 'number' ? money(Math.round(topup.amount * 100)) : '', topup.method, topup.paidOn]
    .filter(Boolean).join(' · ');
  return <div className="space-y-1 rounded-lg border border-amber-200 p-3 text-sm dark:border-amber-900">
    <p className="font-semibold">Top-up reported in flight log</p>
    {details && <p className="break-words">{details}</p>}
    {topup.reference && <p className="whitespace-pre-wrap break-words">{topup.reference}</p>}
    <p>Check the Xero balance before applying credit.</p>
  </div>;
}
