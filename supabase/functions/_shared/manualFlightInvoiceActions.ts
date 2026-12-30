import { savedPrepaidCents, type BalanceSnapshot } from './savedXeroBalances.ts';
import { flightInvoiceDueDate, readFlightInvoicePolicy } from './manualFlightInvoicePolicy.ts';
import {
  cleanFlightText as clean, FlightHireReviewError, ManualFlightReviewError, flightInvoiceBasis, flightMoneyCents as cents, FLIGHT_INVOICE_CUTOVER,
  flightHireHours, manualFlightBookingBasis, manualFlightRateMode, onlyFlightInvoiceEndTimeChanged, priceApprovedFlightSplit, priceManualFlight, type ReviewedHourlyRates, validFlightUuid as uuid,
  flightScholarshipDescription, invoiceHasFlightScholarship, verifyManualFlightInvoice, verifyManualFlightInvoiceLines, xeroFlightInvoiceDay,
} from './manualFlightInvoiceQuote.ts';
import { flightHireDescription, flightInvoiceFields, recoverIssuedFlightInvoice, submitNumberedFlightInvoice } from './xeroFlightInvoiceFormat.ts';
import { planFlightOverpayment, runFlightOverpayment, type OverpaymentOperation } from './flightOverpaymentCorrection.ts';
import { fuelLevyCents, priceIssuedFlightCorrection, withoutFuelLevy } from './issuedFlightChargeCorrection.ts';
import { assertNoXeroCreditCorrection, isXeroFlightOverpaymentAdjustment } from './xeroCreditCorrectionLock.ts';
import { hasSharedFlightBillingScope } from './sharedFlightBilling.ts';
import { getVisitorFlightContact, isVisitorFlightContact, verifyVisitorInvoiceReference, visitorFlightReference, visitorInvoiceEmail } from './visitorFlightInvoice.ts';
import { isPrivateAircraft } from './privateAircraftIdentity.ts';
import { planFlightInvoiceEdit, runFlightInvoiceEdit, type FlightInvoiceEdit } from './stagedFlightInvoiceEdit.ts';

export { FlightHireReviewError };

interface Dependencies {
  day: (date?: Date) => string;
  request: (args: { path: string; method?: string; body?: Record<string, unknown>; idempotencyKey?: string }) => Promise<any>;
  invoice: (id: string) => Promise<any>;
  checkAccounting?: (type: any) => Promise<{ accountCode: string; taxType: string }>;
  confirmAccounting: (flight: any, type: any) => Promise<{ accountCode: string; taxType: string; tracking: unknown[] }>;
  scholarshipAccounting?: (preview: boolean) => Promise<{ accountCode: string; taxType: string; itemCode: string }>;
  ensureScholarshipItem?: (line: { ItemCode: string; AccountCode: string; TaxType: string }) => Promise<void>;
  assertNoHold: (flightId: string, invoiceId?: string) => Promise<void>;
  lockInvoiceCollection?: (invoiceId: string) => Promise<() => Promise<void>>;
  displayBalance?: (contactId: string, refresh: boolean) => Promise<BalanceSnapshot | null>;
  creditItems: (contactId: string) => Promise<{ amount: number; kind: 'overpayment' | 'prepayment' | 'credit_note' }[]>;
  prepareDelivery?: (mode: 'xero_email' | 'stripe_link', invoice: any, flight: any, quote: any) => Promise<{
    send: () => Promise<void>; release?: () => Promise<void>;
  }>;
  allocateCredit: (invoiceId: string, contactId: string, amount: number, creditNoteAmount: number,
    beforeAllocation: () => Promise<void>, onAllocation: (source: Record<string, unknown>) => Promise<void>) =>
    Promise<{ applied: number; allocations: Record<string, unknown>[]; availableCreditAfter?: number; creditNoteCreditAfter?: number }>;
}

type ApplicableLevy = { id: string; name: string; amount: number; basis: string; flight_type_ids: string[] };

const dataOf = <T,>(response: { data: T; error: unknown }): T => {
  if (response.error) throw response.error;
  return response.data;
};
const one = (value: any) => Array.isArray(value) ? value[0] : value;
const usesSharedVisitorContact = (booking: any, review: any) => Boolean(review?.quote?.visitorReference) ||
  (booking?.is_guest_booking === true && !uuid(clean(one(booking.casual)?.xero_contact_id)) && !review?.quote?.alternatePayer && !review?.xero_invoice_id);
const allowsSharedVisitorRate = (name: unknown, aircraftId: string) => manualFlightRateMode(name) === 'payg' ||
  (isPrivateAircraft(aircraftId) && ['ga instruction', 'raaus instruction'].includes(clean(name).toLowerCase()));
const inlineFields = 'status,xero_invoice_id,xero_invoice_number,xero_invoice_status,xero_amount_due_cents,credit_review_required,review_reason,last_error,approved_at,quote,delivery';
const flightJoins = 'aircraft:aircraft_id(registration,make,model,xero_tracking_category_id,xero_tracking_category_name,xero_tracking_option_id,xero_tracking_option_name),student:student_id(name,xero_contact_id,xero_tenant_id),instructor:instructor_id(name),booking:booking_id(id,aircraft_id,instructor_id,external_instructor_name,supervising_instructor_id,start_time,end_time,student_id,booking_purpose,is_guest_booking,guest_name,guest_email,casual_contact_id,trial_flight_voucher_id,flight_type_id,payment_type,private_aircraft_registration,private_aircraft_type,casual:casual_contacts(xero_contact_id))';
const postingBlocked = (flight: any, allowFree = false) => {
  if (flight.has_shared_charge) return 'Approve each payer in Shared flight charges.';
  if (flight.charge_split_status && flight.charge_split_status !== 'approved') return 'Approve the allocation in Split charge approvals first.';
  const booking = one(flight.booking);
  if (booking?.trial_flight_voucher_id) return 'Covered by the voucher workflow.';
  if (flight.stripe_payment_intent_id || flight.stripe_checkout_session_id || flight.xero_payment_id ||
      flight.payment_status === 'paid' || (!allowFree && flight.payment_status === 'free')) {
    return 'Review the existing payment or no-charge record first.';
  }
  return '';
};
const noInvoiceCategories = ['Maintenance', 'BFC Ops', 'Complimentary'];
const canRecordNoInvoice = (flight: any, review: any) => !flight.xero_invoice_id && !review?.xero_invoice_id &&
  (!review || ['excluded', 'correction_required'].includes(review.status)) && !flight.charge_split_status && !postingBlocked(flight, true);
const readNoInvoice = (reason: string) => {
  const [category, ...notes] = clean(reason).split('\n');
  return noInvoiceCategories.includes(category) ? { noInvoiceCategory: category, reason: notes.join('\n') } : {};
};
const canReplaceFlight = (flight: any, booking: any, review: any) => Boolean(
  review?.xero_invoice_id && review.quote && !flight.has_shared_charge &&
  !booking?.trial_flight_voucher_id && !flight.charge_split_status &&
  !flight.xero_payment_id && !flight.stripe_payment_intent_id && !flight.stripe_checkout_session_id &&
  !['paid', 'free'].includes(flight.payment_status) && !review.credit_review_required &&
  !review.quote.adjustments?.length && !review.quote.overpaymentOperation && !review.quote.chargeCorrection,
);

const canVoidReviewedFlight = (flight: any, review: any, booking: any) => canReplaceFlight(flight, booking, review) &&
  ['invoiced', 'correction_required'].includes(review.status) &&
  ['AUTHORISED', 'VOIDED'].includes(review.xero_invoice_status) &&
  (review.xero_invoice_status === 'VOIDED' || (
    review.xero_amount_due_cents > 0 && review.xero_amount_due_cents === review.quote.totalCents
  )) && !review.quote.replacement;

const quotePublic = (quote: any) => quote ? {
  rateName: quote.rateName, fuelLevyCents: fuelLevyCents(quote),
  mode: quote.mode, rateId: quote.rateId, flightDate: quote.flightDate, totalCents: quote.totalCents,
  hireCents: quote.hireCents, levyCents: quote.levyCents, payerName: quote.payerName,
  contactId: quote.contactId, contactName: quote.contactName, hasAdjustments: Boolean(quote.adjustments?.length),
  ...(quote.visitorReference && { visitorReference: quote.visitorReference }),
  ...(quote.alternatePayer && { alternatePayer: true }),
  ...(quote.alternatePayerReference && { alternatePayerReference: quote.alternatePayerReference }),
  ...(quote.scholarshipCents && { scholarshipCents: quote.scholarshipCents }),
  ...(quote.bookingChangeRequiresReview && { bookingChangeRequiresReview: true }),
  ...(quote.prepaidOverride && { prepaidOverride: quote.prepaidOverride }),
  ...(quote.reviewedHireCents != null && { reviewedHireCents: quote.reviewedHireCents }),
  ...(quote.reviewedHourlyRates && { reviewedHourlyRates: quote.reviewedHourlyRates, reason: quote.reason }),
} : null;
const correctionSummary = (original: any, corrected: any, dueCents: number) => ({
  originalTotalCents: original.totalCents, correctedTotalCents: corrected.totalCents,
  differenceCents: corrected.totalCents - original.totalCents, levyCents: corrected.levyCents,
  amountDueCents: dueCents, reason: corrected.reason,
  ...(original.levyCents !== corrected.levyCents || original.rateId !== corrected.rateId ? {
    originalLevyCents: original.levyCents, hireCents: corrected.hireCents,
    rateName: corrected.rateName, accountCode: corrected.payload?.LineItems?.[0]?.AccountCode,
    itemCode: corrected.payload?.LineItems?.[0]?.ItemCode,
  } : {}),
});

const overpaymentSummary = (plan: Pick<OverpaymentOperation, 'allocatedCents' | 'targetCents' | 'availableCents' | 'dueCents' | 'reason'>) => ({
  allocatedCents: plan.allocatedCents, targetCents: plan.targetCents, availableCents: plan.availableCents,
  dueCents: plan.dueCents, reason: plan.reason,
});

const allowsPartialFlightCredit = (quote: any) => quote?.mode === 'payg' ||
  (quote?.mode === 'prepaid' && Boolean(quote.prepaidOverride)) || (
  quote?.mode === 'other' && isPrivateAircraft(quote.basis?.[2]) &&
  ['ga instruction', 'raaus instruction'].includes(clean(quote.rateName).toLowerCase()) &&
  quote.creditCapCents == null && !quote.replacedInvoices?.length
);

const canApplyFlightAccountCredit = (review: any) => review?.status === 'invoiced' &&
  Boolean(review.xero_invoice_id) && (review.quote?.mode === 'prepaid' || allowsPartialFlightCredit(review.quote)) &&
  uuid(review.quote.contactId) &&
  !review.credit_review_required && !review.quote.visitorReference &&
  !review.quote.replacement && !review.quote.overpaymentOperation && !review.quote.adjustments?.length;

const remainingApprovedCredit = (quote: any, dueCents: number) => quote.creditCapCents == null ? dueCents :
  Math.min(dueCents, Math.max(0, quote.creditCapCents - (quote.totalCents - dueCents)));

const reviewSummary = (review: any, flight: any, booking: any) => review ? {
  canVoid: canVoidReviewedFlight(flight, review, booking),
  status: review.status, invoiceId: review.xero_invoice_id, invoiceNumber: review.xero_invoice_number,
  historicalInvoice: Boolean(review.quote?.historicalEvidence),
  invoiceStatus: review.xero_invoice_status, amountDueCents: review.xero_amount_due_cents,
  creditReviewRequired: review.credit_review_required, reason: review.review_reason,
  ...(!review.xero_invoice_id && readNoInvoice(review.review_reason)),
  lastError: review.last_error, approvedAt: review.approved_at,
  deliveryStatus: review.delivery?.status, deliveryMode: review.delivery?.mode,
  approvedTotalCents: review.quote?.totalCents ?? null, quote: quotePublic(review.quote),
  allowsPartialCredit: allowsPartialFlightCredit(review.quote),
  replacement: review.quote?.replacement ? {
    stage: review.quote.replacement.stage,
    reason: review.quote.replacement.reason,
    invoiceNumber: review.xero_invoice_number,
    ...(review.quote.replacement.approved && {
      contactName: review.quote.replacement.approved.contactName,
      totalCents: review.quote.replacement.approved.totalCents,
    }),
  } : null,
  replacedInvoices: (review.quote?.replacedInvoices ?? []).map((invoice: any) => ({
    id: invoice.id, number: invoice.number,
  })),
  prepaidAllocationCents: canApplyFlightAccountCredit(review) &&
    review.xero_invoice_status === 'AUTHORISED' && Number.isSafeInteger(review.xero_amount_due_cents) &&
    review.xero_amount_due_cents > 0
    ? remainingApprovedCredit(review.quote, review.xero_amount_due_cents) : null,
  ...(review.quote?.overpaymentOperation && { overpaymentOperation: { ...overpaymentSummary(review.quote.overpaymentOperation),
    canCancel: !review.quote.overpaymentOperation.pending && review.quote.overpaymentOperation.completed.length === 0 } }),
  canPreviewOverpayment: Boolean(review.xero_invoice_id && !review.credit_review_required && !review.quote?.visitorReference &&
    !review.quote?.adjustments?.length && !review.quote?.alternatePayer && (review.quote?.verifiedOverpaymentId ||
      (review.quote?.totalCents ?? 0) > (review.xero_amount_due_cents ?? Infinity))),
  ...(review.quote?.chargeCorrection && { chargeCorrection: correctionSummary(
    review.quote, review.quote.chargeCorrection.quote, review.xero_amount_due_cents,
  ) }),
  ...(review.quote?.invoiceEdit && { invoiceEdit: {
    phase: review.quote.invoiceEdit.phase,
    creditCents: review.quote.invoiceEdit.allocations.reduce((sum: number, row: any) => sum + row.amountCents, 0),
    releasedCents: review.quote.invoiceEdit.allocations.reduce((sum: number, row: any) =>
      sum + (review.quote.invoiceEdit.released.includes(row.allocationId) ? row.amountCents : 0), 0),
  } }),
} : null;
const stringHash = async (value: unknown) => Array.from(new Uint8Array(await crypto.subtle.digest(
  'SHA-256', new TextEncoder().encode(JSON.stringify(value)),
))).map(byte => byte.toString(16).padStart(2, '0')).join('');

const validFilterDate = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
};

const reportedTopup = (value: any) => value && typeof value === 'object' ? {
  amount: value.amount, method: value.method, reference: value.reference, paidOn: value.paidOn,
} : null;

// Read only the saved balances for this page. Opening the queue must never call Xero.
async function flightPageCredits(db: any, flights: any[]) {
  const credits = new Map<string, { contactId: string; prepaidCents: number; checkedAt: string }>();
  if (!flights.length) return credits;
  try {
    const connection = dataOf<any>(await db.from('xero_connection_settings')
      .select('tenant_id,expected_tenant_id,disconnected_at').eq('id', true).maybeSingle());
    const tenant = connection?.tenant_id;
    if (!tenant || tenant !== connection.expected_tenant_id || connection.disconnected_at) return credits;
    const contacts = new Map<string, string>();
    for (const flight of flights) {
      const booking = one(flight.booking);
      const review = one(flight.review);
      if (flight.has_shared_charge || usesSharedVisitorContact(booking, review)) continue;
      const quote = review?.quote;
      const pilot = one(flight.student);
      const linked = booking?.is_guest_booking ? one(booking.casual)?.xero_contact_id
        : pilot?.xero_tenant_id === tenant ? pilot.xero_contact_id : null;
      const contact = quote?.alternatePayer ? quote.contactId : linked;
      if (!uuid(contact)) continue;
      if ((review?.xero_invoice_id || quote?.contactId) &&
          (quote?.tenantId !== tenant || quote.contactId !== contact)) continue;
      contacts.set(flight.id, contact);
    }
    if (!contacts.size) return credits;
    const rows = dataOf<BalanceSnapshot[]>(await db.from('xero_balance_snapshots')
      .select('contact_id,checked_at,overpayment_cents,prepayment_cents')
      .eq('tenant_id', tenant).in('contact_id', [...new Set(contacts.values())]));
    const byContact = new Map(rows.map(row => [row.contact_id, row]));
    for (const [id, contactId] of contacts) {
      const row = byContact.get(contactId);
      if (row) credits.set(id, { contactId, prepaidCents: savedPrepaidCents(row), checkedAt: row.checked_at });
    }
  } catch {
    // Saved credit is optional. Keep invoice review accessible if the balance store is unavailable.
    console.warn('Could not load saved prepaid balances for flight invoices.');
  }
  return credits;
}

// Only a targeted read after an interrupted response can request a receipt.
// A matching balance alone cannot identify who paid or which credit was used.
async function creditReceipt(db: any, flight: any, actor: string, requestId: string) {
  const review = one(flight?.review);
  if (review?.status !== 'invoiced' || !review.xero_invoice_id || review.credit_review_required ||
      review.last_error || !review.quote?.tenantId || !review.quote.contactId ||
      !Number.isSafeInteger(review.xero_amount_due_cents) || review.xero_amount_due_cents < 0 ||
      review.xero_invoice_status !== (review.xero_amount_due_cents === 0 ? 'PAID' : 'AUTHORISED')) return null;
  const event = dataOf<any>(await db.from('manual_flight_invoice_events').select('details,created_at')
    .eq('flight_log_id', flight.id).eq('actor_id', actor).eq('action', 'credit_allocation_result')
    .eq('details->>creditRequestId', requestId).maybeSingle());
  const result = event?.details;
  if (!result || result.invoiceId !== review.xero_invoice_id || result.contactId !== review.quote?.contactId ||
      result.tenantId !== review.quote?.tenantId || result.amountDueCents !== review.xero_amount_due_cents) return null;
  return {
    requestId, invoiceId: result.invoiceId, appliedCents: cents(result.applied),
    ...(result.availableCreditAfter != null && { prepaidBalance: {
      contactId: result.contactId, checkedAt: event.created_at,
      availableCents: cents(result.availableCreditAfter), creditNoteCents: cents(result.creditNoteCreditAfter ?? 0),
    } }),
  };
}

export async function listManualFlightInvoices(db: any, body: any, actor?: string) {
  const page = Number(body.page ?? 0);
  if (!Number.isSafeInteger(page) || page < 0 || page > 1000) throw new ManualFlightReviewError('Invalid page.');
  const pageSize = 50;
  const flightId = clean(body.flightId);
  if (flightId && !uuid(flightId)) throw new ManualFlightReviewError('Choose a valid flight log.');
  const search = clean(body.filters?.search).slice(0, 100);
  const statuses = body.filters?.statuses ?? [clean(body.filters?.status)].filter(Boolean);
  const billing = clean(body.filters?.billing);
  const from = clean(body.filters?.from);
  const to = clean(body.filters?.to);
  let selection: { ids: string[]; total: number } | undefined;
  const allowedStatuses = ['awaiting', 'attention', 'outstanding', 'paid', 'excluded'];
  if (!flightId && (!Array.isArray(statuses) || statuses.length > allowedStatuses.length ||
      statuses.some(status => !allowedStatuses.includes(status)))) {
    throw new ManualFlightReviewError('Choose valid invoice statuses.');
  }
  if (!flightId && (search || statuses.length || billing || from || to)) {
    if (billing && !['payg', 'prepaid'].includes(billing)) {
      throw new ManualFlightReviewError('Choose a valid billing type.');
    }
    if ((from && !validFilterDate(from)) || (to && !validFilterDate(to)) || (from && to && to < from)) {
      throw new ManualFlightReviewError('Choose a valid flight date range.');
    }
    selection = dataOf(await db.rpc('filter_manual_flight_invoices', {
      p_search: search || null, p_status: statuses.join(',') || null, p_billing: billing || null,
      p_from: from || null, p_to: to || null, p_page: page,
    }));
    if (selection && !selection.ids.length) return { total: selection.total, pageSize, flights: [] };
  }
  const query = db.from('flight_logs').select(
    `id,aircraft_id,start_time,flight_duration,dual_time,solo_time,observations,declared_topup,private_aircraft_registration,has_shared_charge,charge_split_status,payment_status,xero_invoice_id,xero_payment_id,stripe_checkout_session_id,stripe_payment_intent_id,invoice_rate_type_id,flight_type_id,invoice_delivery_preference,${flightJoins},review:manual_flight_invoice_reviews(${inlineFields})`,
    { count: 'exact' },
  ).or(`start_time.gte.${new Date(FLIGHT_INVOICE_CUTOVER).toISOString()},review.not.is.null`).not('is_test_mode', 'is', true)
    .or('stripe_mode.is.null,stripe_mode.neq.test');
  if (flightId) query.eq('id', flightId);
  if (selection) query.in('id', selection.ids);
  const queryPage = selection ? 0 : page;
  const result = await query.order('start_time', { ascending: false }).order('id', { ascending: false }).range(queryPage * pageSize, (queryPage + 1) * pageSize - 1);
  const flights = dataOf<any[]>(result) ?? [];
  const suggestedRateId = (flight: any) => flight.charge_split_status === 'approved'
    ? flight.flight_type_id : flight.invoice_rate_type_id ?? flight.flight_type_id;
  const rateIds = [...new Set(flights.map(suggestedRateId).filter(uuid))];
  const [credits, rateResult] = await Promise.all([
    flightPageCredits(db, flights),
    rateIds.length ? db.from('flight_types').select('id,name').in('id', rateIds).eq('active', true) : null,
  ]);
  const rates = rateResult ? dataOf<{ id: string; name: string }[]>(rateResult) ?? [] : [];
  const rateNames = new Map(rates.map(rate => [rate.id, rate.name]));
  const visitorIds = flights.filter(flight => one(flight.review)?.quote?.visitorReference).map(flight => flight.id);
  const visitorPayments = visitorIds.length
    ? dataOf<{ visitor_flight_log_id: string; xero_invoice_number: string }[]>(await db.from('xero_invoice_portal_payments')
      .select('visitor_flight_log_id,xero_invoice_number').in('visitor_flight_log_id', visitorIds).eq('status', 'needs_review')) ?? []
    : [];
  const visitorPaymentHolds = new Map(visitorPayments.map(payment => [payment.visitor_flight_log_id, payment.xero_invoice_number]));
  const sharedIds = flights.filter(flight => flight.has_shared_charge).map(flight => flight.id);
  const sharedStatuses = sharedIds.length
    ? dataOf<{ flight_log_id: string; status: 'attention' | 'awaiting' | 'outstanding' | 'paid' }[]>(await db
      .from('shared_flight_invoice_statuses').select('flight_log_id,status').in('flight_log_id', sharedIds)) ?? []
    : [];
  const sharedStatusByFlight = new Map(sharedStatuses.map(row => [row.flight_log_id, row.status]));
  return {
    total: selection?.total ?? result.count ?? 0, pageSize,
    ...(actor && flightId && typeof body.creditRequestId === 'string' && uuid(body.creditRequestId) && flights[0]?.id === flightId && {
      creditReceipt: await creditReceipt(db, flights[0], actor, body.creditRequestId),
    }),
    flights: flights.map(flight => {
      const booking = one(flight.booking);
      const review = one(flight.review);
      const useVisitorContact = usesSharedVisitorContact(booking, review);
      const rateId = suggestedRateId(flight);
      const rateName = rateNames.get(rateId);
      return {
        id: flight.id, startedAt: flight.start_time, hours: flight.flight_duration,
        dualHours: flight.dual_time, soloHours: flight.solo_time, observations: clean(flight.observations),
        topup: reportedTopup(flight.declared_topup),
        canRecordNoInvoice: canRecordNoInvoice(flight, review),
        sharedCharge: Boolean(flight.has_shared_charge),
        ...(flight.has_shared_charge && { sharedInvoiceStatus: sharedStatusByFlight.get(flight.id) ?? 'attention' }),
        aircraft: flight.private_aircraft_registration || one(flight.aircraft)?.registration || 'Aircraft pending',
        privateInstruction: isPrivateAircraft(flight.aircraft_id),
        payer: (booking?.is_guest_booking ? booking.guest_name : one(flight.student)?.name) || 'Payer pending',
        instructor: one(flight.instructor)?.name || '', purpose: booking?.booking_purpose,
        prepaidCredit: credits.get(flight.id) ?? null,
        prepaidContactId: useVisitorContact ? null :
          (booking?.is_guest_booking ? one(booking.casual)?.xero_contact_id : one(flight.student)?.xero_contact_id) ?? null,
        deliveryPreference: flight.invoice_delivery_preference,
        visitor: booking?.is_guest_booking ? {
          usesSharedContact: useVisitorContact,
          email: useVisitorContact ? visitorInvoiceEmail(booking.guest_email) : null,
          ...(visitorPaymentHolds.has(flight.id) && { paymentNeedsReview: visitorPaymentHolds.get(flight.id) }),
        } : null,
        suggestedRate: rateName && (!useVisitorContact || allowsSharedVisitorRate(rateName, flight.aircraft_id))
          ? { id: rateId, name: rateName } : null,
        hold: review?.xero_invoice_id ? '' : postingBlocked(flight) || (flight.xero_invoice_id ? 'Already linked to a Xero invoice.' : ''),
        review: reviewSummary(review, flight, booking),
      };
    }),
  };
}

export async function manualFlightInvoiceAction(db: any, ctx: any, action: string, body: any, actor: string, deps: Dependencies) {
  if (!uuid(body.flightId)) throw new ManualFlightReviewError('Choose a flight log.');
  const flightId: string = body.flightId;
  const flight = dataOf(await db.from('flight_logs').select(`*,${flightJoins}`).eq('id', flightId).maybeSingle()) as any;
  if (!flight || !flight.start_time || flight.is_test_mode === true || flight.stripe_mode === 'test' || flight.has_shared_charge) {
    throw new ManualFlightReviewError('This flight is outside the standard approval queue.');
  }
  const review = dataOf(await db.from('manual_flight_invoice_reviews').select('*').eq('flight_log_id', flightId).maybeSingle()) as any;
  if (review?.quote?.historicalEvidence && action !== 'refresh-manual-flight-invoice') {
    throw new ManualFlightReviewError('This invoice was issued before portal billing. Review changes in Xero.');
  }
  if (!review && Date.parse(flight.start_time) < Date.parse(FLIGHT_INVOICE_CUTOVER)) {
    throw new ManualFlightReviewError('This flight is outside the standard approval queue.');
  }
  const summary = (current: any) => reviewSummary(current, flight, booking);
  const approvedSplit = flight.charge_split_status === 'approved';
  const booking = one(flight.booking);
  const payer = one(flight.student);
  const aircraft = one(flight.aircraft);
  const tenantId = clean(ctx?.connection?.tenant_id);
  const linkedContactId = clean(booking?.is_guest_booking ? one(booking.casual)?.xero_contact_id : payer?.xero_contact_id);
  const contactLinked = uuid(linkedContactId) &&
    (booking?.is_guest_booking || !payer?.xero_tenant_id || payer.xero_tenant_id === tenantId);
  const useVisitorContact = usesSharedVisitorContact(booking, review);
  const canSelectPayer = !review?.xero_invoice_id && !flight.xero_invoice_id &&
    (!review || review.status === 'excluded') && !flight.charge_split_status && !postingBlocked(flight);
  const canShareCharge = !review && uuid(flight.student_id) && !booking?.is_guest_booking &&
    !flight.xero_invoice_id && !flight.charge_split_status && !flight.flight_billing_choice &&
    !flight.declared_topup && !postingBlocked(flight);
  const needsXeroContact = canSelectPayer && !contactLinked && !useVisitorContact;
  const selectedInitialContact = () => {
    const id = clean(body.contactId);
    if (id && (!uuid(id) || !canSelectPayer)) {
      throw new ManualFlightReviewError('Choose an active Xero contact for an eligible unbilled flight.');
    }
    return id || undefined;
  };
  const payerName = (booking?.is_guest_booking ? booking.guest_name : payer?.name) || 'Payer pending';
  const aircraftName = flight.private_aircraft_registration || aircraft?.registration || 'Aircraft';
  const alternatePayerReference = () => booking?.is_guest_booking
    ? visitorFlightReference(booking.guest_name, aircraftName)
    : `Flight · ${clean(payerName).replace(/\s+/g, ' ').slice(0, 110)} · ${aircraftName}`.slice(0, 255);
  const flightDate = deps.day(new Date(flight.start_time));
  // Only club-aircraft hire was affected by the original fuel levy change.
  const beforeOriginalLevyRollout = !isPrivateAircraft(flight.aircraft_id) && !flight.flight_type_id && flightDate < '2026-12-07';
  let levyRequest: Promise<ApplicableLevy[]> | undefined;
  const activeLevies = () => levyRequest ??= Promise.resolve(
    db.from('aircraft_levies').select('id,name,amount,basis,flight_type_ids').eq('aircraft_id', flight.aircraft_id)
      .eq('enabled', true).lte('starts_on', flightDate).gte('ends_on', flightDate).order('id'),
  ).then(result => (dataOf(result) ?? []) as ApplicableLevy[]);
  const needsReviewedHire = (levies: ApplicableLevy[], rateId: string) => beforeOriginalLevyRollout &&
    !levies.some(levy => levy.name === 'Fuel levy' && levy.basis === 'hour' && levy.flight_type_ids.includes(rateId));
  const hourlyHireHours = flightHireHours(flight);
  const operationId = `manual-flight-invoice-${flightId}`;
  const token = crypto.randomUUID();
  const claim = async (operation: string, quote?: any, reason?: string) => {
    const result = await db.rpc('claim_manual_flight_invoice_review', {
      p_flight_id: flightId, p_actor: actor, p_token: token, p_action: operation,
      p_quote: quote ?? null, p_reason: reason ?? null,
    });
    if (result.error?.code === 'P0001') throw new ManualFlightReviewError(result.error.message);
    return dataOf(result) as any;
  };
  const record = async (event: string, details: Record<string, unknown>) => dataOf(await db
    .from('manual_flight_invoice_events').insert({ flight_log_id: flightId, actor_id: actor, action: event, details }));
  const update = async (values: Record<string, unknown>) => {
    const saved = dataOf(await db.from('manual_flight_invoice_reviews').update({ ...values, updated_at: new Date().toISOString() })
      .eq('flight_log_id', flightId).eq('operation_token', token).select('*').maybeSingle()) as any;
    if (!saved) throw new ManualFlightReviewError('This review changed. Refresh and confirm the Xero outcome.');
    return saved;
  };

  const assertNoRecordedFlightReceipts = async (message = 'Reconcile the payment already recorded against this flight before replacing the invoice.') => {
    const receipts = dataOf(await db.from('account_transactions').select('id').eq('flight_log_id', flightId)
      .or('verified_status.is.null,verified_status.neq.rejected').limit(1)) as any[];
    if (receipts?.length) throw new ManualFlightReviewError(message);
  };

  if (action === 'exclude-manual-flight-invoice') {
    if (body.confirm !== true) throw new ManualFlightReviewError('Confirm that this flight does not need an invoice.');
    if (!canRecordNoInvoice(flight, review)) {
      throw new ManualFlightReviewError('Review the existing invoice, payment, voucher or split before marking this flight as no invoice.');
    }
    const category = clean(body.category);
    if (category && !noInvoiceCategories.includes(category)) throw new ManualFlightReviewError('Choose a valid no-invoice category.');
    const note = clean(body.reason);
    const reason = [category, note].filter(Boolean).join('\n');
    if (reason.length < 5 || reason.length > 500) {
      throw new ManualFlightReviewError('Enter a reason between 5 and 500 characters.');
    }
    await deps.assertNoHold(flightId);
    await assertNoRecordedFlightReceipts('Reconcile the payment recorded against this flight before marking it as no invoice.');
    return { review: summary(await claim('exclude', undefined, reason)) };
  }
  if (!tenantId || tenantId !== ctx.connection.expected_tenant_id || ctx.connection.disconnected_at ||
      !hasSharedFlightBillingScope(ctx.connection.scope)) {
    throw new ManualFlightReviewError('Connect the verified Bendigo Flying Club Xero organisation with invoice and payment permissions.');
  }
  const policy = readFlightInvoicePolicy(ctx.settings);
  const assertPosting = (allowed: boolean, actionLabel: string) => {
    if (!allowed) throw new ManualFlightReviewError(`${actionLabel} is paused in Settings → Integrations → Xero accounting.`);
    if (ctx.connection.posting_enabled !== true || ctx.connection.connection_mode !== 'posting') {
      throw new ManualFlightReviewError('Enable Xero posting for the verified club organisation first.');
    }
  };

  const creditBalance = async (contactId: string) => {
    const items = await deps.creditItems(contactId);
    return { contactId,
      availableCents: items.reduce((sum, item) => sum + cents(item.amount), 0),
      creditNoteCents: items.reduce((sum, item) => item.kind === 'credit_note' ? sum + cents(item.amount) : sum, 0),
    };
  };
  const readActiveXeroContact = async (contactId: string) => {
    if (!uuid(contactId)) return null;
    const contact = (await deps.request({ path: `Contacts/${contactId}` }))?.Contacts?.[0];
    return contact?.ContactID === contactId && contact.ContactStatus === 'ACTIVE' && !isVisitorFlightContact(contact) ? contact : null;
  };
  const getActivePayerContact = async () => useVisitorContact
    ? await getVisitorFlightContact(deps.request)
    : contactLinked ? await readActiveXeroContact(linkedContactId) : null;

  if (action === 'get-manual-flight-prepaid-balance') {
    const issuedQuote = review?.xero_invoice_id ? review.quote : null;
    const creditContactId = issuedQuote?.alternatePayer === true ? issuedQuote.contactId
      : !useVisitorContact && contactLinked ? linkedContactId : '';
    if (!uuid(creditContactId) || issuedQuote?.visitorReference ||
        (issuedQuote && (issuedQuote.tenantId !== tenantId || issuedQuote.contactId !== creditContactId))) {
      return { availableCents: null, contactId: null };
    }
    // Only the display action may use a snapshot. Approval and allocation use their live reads.
    if (deps.displayBalance && !booking?.is_guest_booking && !issuedQuote?.alternatePayer && payer?.xero_tenant_id === tenantId) {
      const row = await deps.displayBalance(creditContactId, body.forceRefresh === true);
      if (row && row.tenant_id === tenantId && row.contact_id === creditContactId) {
        return { contactId: creditContactId, checkedAt: row.checked_at, creditNoteCents: row.credit_note_cents,
          availableCents: row.overpayment_cents + row.prepayment_cents + row.credit_note_cents };
      }
    }
    if (!await readActiveXeroContact(creditContactId)) return { availableCents: null, contactId: null };
    return await creditBalance(creditContactId);
  }

  const assertApprovedCreditPayer = async (quote: any) => {
    if (quote.tenantId !== tenantId) throw new ManualFlightReviewError('This approval belongs to a different Xero organisation.');
    if (quote.alternatePayer === true) {
      // A named contact chosen for an invoice belongs to that approval only.
      if (!await readActiveXeroContact(quote.contactId)) {
        throw new ManualFlightReviewError('Verify that the approved Xero contact is still active before applying credit.');
      }
    } else if (!contactLinked || linkedContactId !== quote.contactId) {
      throw new ManualFlightReviewError('The linked Xero payer changed. Review the invoice before applying credit.');
    }
  };

  const scholarshipLine = async (amount: number, preview = action.startsWith('preview-')) => {
    if (!deps.scholarshipAccounting) throw new ManualFlightReviewError('Scholarship accounting is unavailable.');
    const mapping = await deps.scholarshipAccounting(preview);
    return { Description: flightScholarshipDescription, Quantity: 1, UnitAmount: amount / 100,
      ItemCode: mapping.itemCode, AccountCode: mapping.accountCode, TaxType: mapping.taxType };
  };
  const assertScholarshipMapping = async (quote: any) => {
    if (!quote.scholarshipCents) return;
    const current = await scholarshipLine(quote.scholarshipCents, false);
    if (!Object.entries(current).every(([key, value]) => quote.scholarshipLine?.[key] === value)) {
      throw new ManualFlightReviewError('Scholarship accounting changed. Check the approved invoice before posting.');
    }
  };

  const makeQuote = async (selectedContactId?: string, intent: 'initial' | 'replacement' | 'correction' = 'initial') => {
    const savedAlternate = intent === 'correction' && review?.xero_invoice_id && review.quote?.alternatePayer
      ? review.quote : null;
    if (savedAlternate && (savedAlternate.tenantId !== tenantId || !uuid(savedAlternate.contactId))) {
      throw new ManualFlightReviewError('Verify the approved Xero billing contact before correcting this invoice.');
    }
    const sharedVisitorPayer = useVisitorContact && !selectedContactId && !savedAlternate;
    if (!uuid(body.rateId)) throw new ManualFlightReviewError('Choose the flight’s payment type.');
    if (!selectedContactId && !contactLinked && !sharedVisitorPayer && !savedAlternate) {
      throw new ManualFlightReviewError('Choose an active Xero contact before approving this flight invoice.');
    }
    const requiresReviewedHire = beforeOriginalLevyRollout && needsReviewedHire(await activeLevies(), body.rateId);
    const reviewedHireCents = body.reviewedHireCents ?? undefined;
    const hourlyOverride: unknown = body.reviewedHourlyRates ?? undefined;
    if (approvedSplit && (body.rateId !== flight.flight_type_id || reviewedHireCents !== undefined || hourlyOverride !== undefined)) {
      throw new FlightHireReviewError('Use the rate and amount already approved for the member allocation.');
    }
    if (reviewedHireCents !== undefined && hourlyOverride !== undefined) {
      throw new FlightHireReviewError('Choose either custom hourly rates or a custom hire total.');
    }

    let reviewedHourlyRates: ReviewedHourlyRates | undefined;
    if (hourlyOverride !== undefined) {
      if (typeof hourlyOverride !== 'object' || hourlyOverride === null || Array.isArray(hourlyOverride) ||
          Object.keys(hourlyOverride).some(key => key !== 'soloCents' && key !== 'dualCents')) {
        throw new FlightHireReviewError('Enter valid custom hourly rates.');
      }
      const { soloCents, dualCents } = hourlyOverride as ReviewedHourlyRates;
      if (soloCents === undefined && dualCents === undefined) throw new FlightHireReviewError('Enter a custom hourly rate.');
      if ((soloCents !== undefined && (!Number.isSafeInteger(soloCents) || soloCents < 0 || hourlyHireHours.solo <= 0)) ||
          (dualCents !== undefined && (!Number.isSafeInteger(dualCents) || dualCents < 0 || hourlyHireHours.dual <= 0))) {
        throw new FlightHireReviewError('Enter valid hourly rates for the hours being billed.');
      }
      if (requiresReviewedHire && ((hourlyHireHours.solo > 0 && soloCents === undefined) ||
          (hourlyHireHours.dual > 0 && dualCents === undefined))) {
        throw new FlightHireReviewError('Enter the original hourly rate for each part of this flight.');
      }
      reviewedHourlyRates = { soloCents, dualCents };
    }

    if (requiresReviewedHire && reviewedHireCents === undefined && !reviewedHourlyRates) {
      throw new FlightHireReviewError('This pre-levy flight has no saved price. Enter the actual hire amount including GST for the date flown.');
    }
    if (reviewedHireCents !== undefined && (!Number.isSafeInteger(reviewedHireCents) || reviewedHireCents <= 0)) {
      throw new FlightHireReviewError('Enter a valid aircraft hire amount.');
    }
    const reason = clean(body.reason);
    if ((reviewedHireCents !== undefined || reviewedHourlyRates) && (reason.length < 5 || reason.length > 500)) {
      throw new FlightHireReviewError('Record the source or reason for the reviewed hire amount.');
    }
    const [type, rate, levyRows, contact] = await Promise.all([
      db.from('flight_types').select('id,name,xero_item_code,xero_account_code').eq('id', body.rateId).eq('active', true).maybeSingle().then(dataOf),
      db.from('aircraft_rates').select('charge_type,solo_rate,dual_rate,flat_surcharge,weekend_surcharge')
        .eq('aircraft_id', flight.aircraft_id).eq('flight_type_id', body.rateId).maybeSingle().then(dataOf),
      activeLevies().then(rows => rows.filter(levy => levy.flight_type_ids.includes(body.rateId))),
      savedAlternate ? { ContactID: savedAlternate.contactId, Name: savedAlternate.contactName }
        : selectedContactId ? readActiveXeroContact(selectedContactId) : getActivePayerContact(),
    ]) as any[];
    if (!type || !rate) throw new ManualFlightReviewError('This aircraft has no active rate for that payment type.');
    if (reviewedHourlyRates && rate.charge_type !== 'tach') {
      throw new FlightHireReviewError('Choose a custom hire total for this flight type.');
    }
    if (!contact) throw new ManualFlightReviewError('Verify the payer’s active Xero contact.');
    let pricing;
    const alternatePayer = Boolean(savedAlternate || (selectedContactId && (!contactLinked || selectedContactId !== linkedContactId)));
    let mode = sharedVisitorPayer ? 'payg' : savedAlternate?.mode === 'other' ? 'other' : manualFlightRateMode(type.name);
    if (sharedVisitorPayer && (approvedSplit || !allowsSharedVisitorRate(type.name, flight.aircraft_id))) {
      throw new ManualFlightReviewError('Use PAYG or an eligible private-aircraft instruction rate for a one-off visitor invoice.');
    }
    let creditCapCents = null;
    if (approvedSplit) {
      const [split, method] = await Promise.all([
        db.from('flight_charge_split_approvals').select('gross,flight_hours,member_amount,proposal,allocations')
          .eq('flight_log_id', flightId).maybeSingle().then(dataOf),
        db.from('payment_methods').select('id').eq('system_key', 'pilot_account').eq('active', true).maybeSingle().then(dataOf),
      ]) as any[];
      pricing = priceApprovedFlightSplit(flight, split, rate);
      creditCapCents = split.allocations.filter((row: any) => row.destination === 'payment' && method?.id && row.paymentMethodId === method.id)
        .reduce((sum: number, row: any) => sum + cents(row.amount), 0);
      mode = creditCapCents > 0 ? 'prepaid' : 'other';
    } else pricing = priceManualFlight(flight, rate, levyRows ?? [], flightDate, reviewedHireCents, reviewedHourlyRates);
    const alternateReference = clean(savedAlternate?.alternatePayerReference) ||
      (alternatePayer && intent === 'initial' ? alternatePayerReference() : undefined);
    const scholarshipCents = (intent === 'initial' ? body.scholarshipCents : review?.quote?.scholarshipCents) ?? 0;
    if (!Number.isSafeInteger(scholarshipCents) || scholarshipCents < 0 || pricing.totalCents + scholarshipCents > 2_147_483_647) {
      throw new ManualFlightReviewError('Enter a valid optional scholarship contribution.');
    }
    if (scholarshipCents && (approvedSplit || action === 'share-manual-flight-charge')) {
      throw new ManualFlightReviewError('Scholarship contributions are available on individual flight invoices.');
    }
    const scholarship = scholarshipCents ? {
      scholarshipCents, scholarshipLine: intent === 'correction' ? review.quote.scholarshipLine : await scholarshipLine(scholarshipCents),
    } : {};
    return { ...pricing, ...scholarship, totalCents: pricing.totalCents + scholarshipCents,
      flightDate, dueDate: flightInvoiceDueDate(deps.day(), policy.dueDays), mode, creditCapCents, rateId: type.id, rateName: type.name, reviewedHireCents: reviewedHireCents ?? null,
      ...(reviewedHourlyRates && { reviewedHourlyRates }), reason, payerName, contactId: contact.ContactID, contactName: clean(contact.Name), tenantId,
      basis: flightInvoiceBasis(flight), bookingBasis: manualFlightBookingBasis(booking), type,
      ...(alternatePayer && { alternatePayer: true }),
      ...(alternateReference && { alternatePayerReference: alternateReference }),
      ...(sharedVisitorPayer && { visitorReference: visitorFlightReference(booking?.guest_name, aircraftName) }) };
  };

  const linkedInvoiceIds = async (ids: string[]) => {
    const [otherFlights, adjustments, shares, groundSessions, memberships] = await Promise.all([
      db.from('flight_logs').select('xero_invoice_id').in('xero_invoice_id', ids).neq('id', flightId).then(dataOf),
      db.from('manual_flight_invoice_adjustments').select('xero_document_id').in('xero_document_id', ids)
        .neq('flight_log_id', flightId).then(dataOf),
      ...['flight_charge_shares', 'ground_session_logs', 'membership_financial_periods'].map(table =>
        db.from(table).select('xero_invoice_id').in('xero_invoice_id', ids).then(dataOf)),
    ]) as any[][];
    return new Set([
      ...[otherFlights, shares, groundSessions, memberships].flat().map(row => row.xero_invoice_id),
      ...adjustments.map(row => row.xero_document_id),
    ]);
  };

  const candidatesForDay = async (quote: { contactId: string; visitorReference?: string; alternatePayerReference?: string }):
    Promise<{ id: string; number: string; totalCents: number; status: string }[]> => {
    const parts = flightDate.split('-').map(Number).join(',');
    const where = `Contact.ContactID==Guid("${quote.contactId}")&&Date==DateTime(${parts})&&Type=="ACCREC"`;
    const result = await deps.request({ path: `Invoices?where=${encodeURIComponent(where)}&page=1` });
    if (!Array.isArray(result?.Invoices) || result.Invoices.length >= 100) throw new ManualFlightReviewError('Review this contact’s invoices in Xero before continuing.');
    const invoices = result.Invoices.filter((invoice: any) => uuid(invoice.InvoiceID) &&
      !isXeroFlightOverpaymentAdjustment(invoice.Reference) && ['AUTHORISED','PAID','DRAFT','SUBMITTED'].includes(invoice.Status) &&
      (!quote.alternatePayerReference || clean(invoice.Url) === flightInvoiceFields(flightId).Url) &&
      (!quote.visitorReference || (clean(invoice.Reference) === quote.visitorReference &&
        (!clean(invoice.Url) || clean(invoice.Url) === flightInvoiceFields(flightId).Url))));
    const ids = invoices.map((invoice: any) => invoice.InvoiceID);
    if (!ids.length) return [];
    const linked = await linkedInvoiceIds(ids);
    return invoices.filter((invoice: any) => !linked.has(invoice.InvoiceID)).map((invoice: any) => ({
      id: invoice.InvoiceID, number: invoice.InvoiceNumber, totalCents: cents(invoice.Total), status: invoice.Status,
    }));
  };
  const assertOriginalPayerNotInvoiced = async (quote: { alternatePayer?: boolean }) => {
    if (!quote.alternatePayer || !contactLinked) return;
    const earlier = await candidatesForDay({ contactId: linkedContactId, alternatePayerReference: alternatePayerReference() });
    if (earlier.length) {
      throw new ManualFlightReviewError('This flight already has an invoice under the original Xero contact. Link that invoice and use Change Xero contact.');
    }
  };
  const trialRateEligible = (current: any) => current?.quote?.mode === 'payg' && !current.quote.visitorReference &&
    !current.quote.chargeCorrection && current.xero_amount_due_cents === current.quote.totalCents &&
    current.quote.levyCents === fuelLevyCents(current.quote);
  const isTrialRate = (label: string) => /^\d+\s*min(?:ute)?s?\s+(gift voucher|trial flight|tif)$/i.test(clean(label));
  const optionRows = async (namedContact = false) => {
    const rows = dataOf(await db.from('aircraft_rates').select('flight_type_id,charge_type,solo_rate,dual_rate,flight_types(name,active)')
      .eq('aircraft_id', flight.aircraft_id).not('charge_type', 'in', '(free,not_used)')) as any[];
    return (rows ?? []).filter(row => one(row.flight_types)?.active &&
      (!approvedSplit || row.flight_type_id === flight.flight_type_id) &&
      (namedContact || !useVisitorContact || (!approvedSplit && allowsSharedVisitorRate(one(row.flight_types).name, flight.aircraft_id)))).map(row => ({
      id: row.flight_type_id, label: one(row.flight_types).name, chargeType: row.charge_type,
      ...(row.charge_type === 'flat' && isTrialRate(one(row.flight_types).name) && trialRateEligible(review) && { trialEdit: true }),
      soloRate: Number(row.solo_rate), dualRate: Number(row.dual_rate),
    }));
  };
  const readQuotedInvoice = async (quote: any, id: string, expectedNumber?: string, isAdjustment = false, allowUnapproved = false) => {
    if (!quote || quote.tenantId !== tenantId) throw new ManualFlightReviewError('This approval belongs to a different Xero organisation.');
    const invoice = await deps.invoice(id);
    if (!isAdjustment) verifyVisitorInvoiceReference(invoice, quote);
    const totals = verifyManualFlightInvoice(invoice, quote.contactId, id, expectedNumber, allowUnapproved);
    return { invoice, ...totals };
  };
  const findAdjustmentId = async (reference: string, contactId: string, creditNote: boolean) => {
    if (uuid(reference)) return reference;
    if (reference.length > 255 || /\p{Cc}/u.test(reference) || !uuid(contactId)) {
      throw new ManualFlightReviewError('Enter the document number exactly as shown in Xero.');
    }
    const collection = creditNote ? 'CreditNotes' : 'Invoices';
    const numberField = creditNote ? 'CreditNoteNumber' : 'InvoiceNumber';
    const idField = creditNote ? 'CreditNoteID' : 'InvoiceID';
    const type = creditNote ? 'ACCRECCREDIT' : 'ACCREC';
    const documentName = creditNote ? 'credit note' : 'invoice';
    const where = encodeURIComponent(`${numberField}==${JSON.stringify(reference)}&&Contact.ContactID==Guid("${contactId}")&&Type=="${type}"`);
    const rows = (await deps.request({ path: `${collection}?where=${where}&page=1&pageSize=2` }))?.[collection];
    if (!Array.isArray(rows)) throw new ManualFlightReviewError(`Xero could not verify the ${documentName} number. Try again.`);
    const matches = rows.filter(row => clean(row?.[numberField]) === reference &&
      row.Contact?.ContactID === contactId && row.Type === type && uuid(row[idField]));
    if (!matches.length) throw new ManualFlightReviewError(`No Xero ${documentName} matches that number for this payer.`);
    if (matches.length !== 1) throw new ManualFlightReviewError(`More than one Xero ${documentName} matched. Verify the document in Xero.`);
    return clean(matches[0][idField]);
  };
  const readAdjustment = async (adjustment: any, quote: any, root: any, expectedNumber?: string) => {
    const { id, kind, signedAmountCents } = adjustment;
    const referenceMatches = (document: any) => Boolean(
      clean(document.Reference).includes(flightId) ||
      (root.InvoiceNumber && clean(document.Reference).includes(root.InvoiceNumber))
    );
    if (kind === 'additional_invoice') {
      const posted = await readQuotedInvoice(quote, id, expectedNumber, true);
      if (posted.totalCents !== signedAmountCents || !referenceMatches(posted.invoice) || id === root.InvoiceID) {
        throw new ManualFlightReviewError('The additional invoice must match the approved increase and reference the original flight or invoice.');
      }
      return posted.dueCents;
    }
    const credit = (await deps.request({ path: `CreditNotes/${id}` }))?.CreditNotes?.[0];
    const allocated = (credit?.Allocations ?? []).filter((row: any) => row.Invoice?.InvoiceID === root.InvoiceID)
      .reduce((sum: number, row: any) => sum + cents(row.Amount), 0);
    if (credit?.CreditNoteID !== id || (expectedNumber && clean(credit.CreditNoteNumber) !== expectedNumber) ||
        credit.Contact?.ContactID !== quote.contactId || credit.CurrencyCode !== 'AUD' ||
        credit.Type !== 'ACCRECCREDIT' || credit.HasValidationErrors || !['AUTHORISED','PAID'].includes(credit.Status) ||
        cents(credit.Total) !== -signedAmountCents ||
        !(allocated === -signedAmountCents || (cents(root.AmountDue) === 0 && referenceMatches(credit)))) {
      throw new ManualFlightReviewError('The credit note must match the approved reduction and be allocated to the original invoice or reference a fully settled invoice.');
    }
    return 0;
  };
  const registerAdjustment = async (adjustment: any) => {
    const existing = dataOf(await db.from('manual_flight_invoice_adjustments').select('*')
      .eq('xero_document_id', adjustment.id).maybeSingle()) as any;
    if (existing) {
      if (existing.flight_log_id !== flightId || existing.document_kind !== adjustment.kind ||
          existing.signed_amount_cents !== adjustment.signedAmountCents) throw new ManualFlightReviewError('This Xero adjustment is already linked to another review.');
      return;
    }
    const linkedAsInvoice = dataOf(await db.from('flight_logs').select('id').eq('xero_invoice_id', adjustment.id)
      .neq('id', flightId).limit(1)) as any[];
    if (linkedAsInvoice?.length) throw new ManualFlightReviewError('This document already links to another flight.');
    dataOf(await db.from('manual_flight_invoice_adjustments').insert({
      xero_document_id: adjustment.id, flight_log_id: flightId,
      document_kind: adjustment.kind, signed_amount_cents: adjustment.signedAmountCents,
    }));
  };
  const attachInvoice = async (locked: any, invoice: any, dueCents: number, status = 'invoiced', quote = locked.quote) => {
    if ((await linkedInvoiceIds([invoice.InvoiceID])).has(invoice.InvoiceID)) {
      throw new ManualFlightReviewError('This Xero invoice belongs to another charge.');
    }
    return dataOf(await db.rpc('project_manual_flight_invoice', {
      p_flight_id: flightId, p_token: token, p_invoice_id: invoice.InvoiceID,
      p_number: invoice.InvoiceNumber, p_invoice_status: invoice.Status, p_due_cents: dueCents,
      p_status: status, p_quote: quote, p_tenant_id: tenantId,
    }));
  };

  const currentBasis = flightInvoiceBasis(flight);
  const staleChargeCorrection = (current: any) => Boolean(current?.quote?.chargeCorrection &&
    (current.quote.bookingChangeRequiresReview ||
      JSON.stringify(current.quote.chargeCorrection.quote?.basis) !== JSON.stringify(currentBasis)));
  const canEditOriginal = (current: any) => Boolean(current?.xero_invoice_id && current.quote &&
    ['invoiced', 'correction_required'].includes(current.status) && !current.credit_review_required &&
    !current.quote.adjustments?.length && !current.quote.replacement && !current.quote.bookingChangeRequiresReview && !flight.charge_split_status &&
    !booking?.trial_flight_voucher_id &&
    (JSON.stringify(current.quote.basis) === JSON.stringify(currentBasis) ||
      onlyFlightInvoiceEndTimeChanged(current.quote.basis, currentBasis)));

  const replacement = review?.quote?.replacement;
  if (replacement && !['void-manual-flight-invoice', 'preview-flight-replacement', 'issue-flight-replacement',
    'recover-flight-replacement'].includes(action)) {
    throw new ManualFlightReviewError('Continue the void or replacement in Flight invoices.');
  }

  const originalCharge = review?.quote;
  const canKeepApprovedCharge = Boolean(!originalCharge?.bookingChangeRequiresReview &&
    originalCharge?.lines?.hire && Array.isArray(originalCharge.lines.levies) &&
    Number.isSafeInteger(originalCharge.totalCents) && originalCharge.totalCents > 0 &&
    JSON.stringify(originalCharge.basis) === JSON.stringify(currentBasis));

  const reviewedReplacementQuote = async () => {
    if (!uuid(body.contactId)) throw new ManualFlightReviewError('Choose an active Xero contact for this invoice.');
    if (body.keepApprovedCharge === true) {
      if (!canKeepApprovedCharge) throw new ManualFlightReviewError('Review the flight rate and amount before replacing this invoice.');
      const [type, contact] = await Promise.all([
        db.from('flight_types').select('id,name,xero_item_code,xero_account_code').eq('id', originalCharge.rateId).eq('active', true).maybeSingle().then(dataOf),
        readActiveXeroContact(body.contactId),
      ]) as any[];
      if (!type || !contact) throw new ManualFlightReviewError('Verify the active Xero contact and flight rate.');
      return {
        keepApprovedCharge: true, hireCents: originalCharge.hireCents, levyCents: originalCharge.levyCents,
        totalCents: originalCharge.totalCents, lines: originalCharge.lines, payerName,
        reviewedHireCents: originalCharge.reviewedHireCents, reviewedHourlyRates: originalCharge.reviewedHourlyRates,
        ...(originalCharge.scholarshipCents && { scholarshipCents: originalCharge.scholarshipCents,
          scholarshipLine: await scholarshipLine(originalCharge.scholarshipCents) }),
        flightDate, dueDate: flightInvoiceDueDate(deps.day(), policy.dueDays), mode: manualFlightRateMode(type.name),
        rateId: type.id, rateName: type.name, type, tenantId, basis: currentBasis, reason: replacement.reason,
        contactId: contact.ContactID, contactName: clean(contact.Name), alternatePayer: !contactLinked || contact.ContactID !== linkedContactId,
      };
    }
    if (!Number.isSafeInteger(body.reviewedHireCents) || body.reviewedHireCents <= 0) {
      throw new ManualFlightReviewError('Enter the corrected hire amount including GST.');
    }
    const quote = await makeQuote(clean(body.contactId), 'replacement');
    if (!Number.isSafeInteger(quote.totalCents) || quote.totalCents > 2_147_483_647) {
      throw new ManualFlightReviewError('The replacement amount exceeds the invoice limit.');
    }
    return quote;
  };

  if (action === 'preview-flight-replacement') {
    if (replacement?.stage !== 'voided' || review.xero_invoice_status !== 'VOIDED' ||
        review.quote.tenantId !== tenantId || !canReplaceFlight(flight, booking, review)) {
      throw new ManualFlightReviewError('Verify the original invoice is voided before preparing its replacement.');
    }
    const options = await optionRows(true);
    if (!body.rateId && body.keepApprovedCharge !== true) return {
      options, originalTotalCents: canKeepApprovedCharge ? originalCharge.totalCents : null,
    };
    const quote = await reviewedReplacementQuote();
    const accounting = await deps.checkAccounting?.(quote.type);
    return { options, quote: { ...quotePublic(quote), rateName: quote.rateName, dueDate: quote.dueDate },
      accounting, fingerprint: await stringHash([review.xero_invoice_id, quote]) };
  }

  if (action === 'preview-manual-flight-invoice') {
    const selectedContact = selectedInitialContact();
    const [rates, levies] = await Promise.all([optionRows(Boolean(selectedContact)), beforeOriginalLevyRollout ? activeLevies() : []]);
    const options = rates.map(rate => ({ ...rate, requiresReviewedHire: needsReviewedHire(levies, rate.id) }));
    const requiresReviewedHire = beforeOriginalLevyRollout && (body.rateId
      ? needsReviewedHire(levies, body.rateId)
      : options.every(option => option.requiresReviewedHire));
    const hold = review?.xero_invoice_id ? '' : postingBlocked(flight) || (!review && flight.xero_invoice_id ? 'Already linked to a Xero invoice.' : '');
    const canEditAfterEndTimeChange = review?.status === 'correction_required' &&
      canEditOriginal(review) && !review.quote.overpaymentOperation &&
      onlyFlightInvoiceEndTimeChanged(review.quote.basis, currentBasis);
    if (!body.rateId || (hold && !review?.xero_invoice_id)) return { options, hold, review: summary(review), flightDate, approvedSplit, requiresReviewedHire, hourlyHireHours,
      staleChargeCorrection: staleChargeCorrection(review), canEditAfterEndTimeChange, canSelectPayer, needsXeroContact };
    const quote = await makeQuote(selectedContact, review?.xero_invoice_id ? 'correction' : 'initial');
    const [candidates, accounting, payerBalance] = await Promise.all([
      review?.xero_invoice_id ? [] : candidatesForDay(quote),
      review?.xero_invoice_id ? null : deps.checkAccounting?.(quote.type).catch(error => {
        if (error instanceof ManualFlightReviewError) return { issue: error.message };
        throw error;
      }),
      !review?.xero_invoice_id && selectedContact && quote.mode === 'prepaid' ? creditBalance(quote.contactId) : undefined,
    ]);
    const topup = !quote.alternatePayer && quote.mode === 'prepaid' ? reportedTopup(flight.declared_topup) : null;
    return { options, hold, review: summary(review), flightDate, candidates, accounting, approvedSplit, requiresReviewedHire, hourlyHireHours, topup, canSelectPayer, needsXeroContact, payerBalance,
      canEditAfterEndTimeChange,
      sharePilotId: canShareCharge && !quote.alternatePayer && !quote.scholarshipCents ? flight.student_id : undefined, fingerprint: await stringHash(quote),
      quote: { ...quotePublic(quote), dueDate: quote.dueDate, prepaidRequiredCents: quote.mode === 'prepaid' ? quote.creditCapCents ?? quote.totalCents : null,
        rateName: quote.rateName, lines: quote.lines, clubFundedCents: quote.clubFundedCents, configuredHireCents: quote.configuredHireCents,
        soloRate: quote.soloRate, dualRate: quote.dualRate,
        ...('hourlyHireBasis' in quote && { hourlyHireBasis: quote.hourlyHireBasis }) } };
  }

  if (action === 'share-manual-flight-charge') {
    const { secondPayerId, secondCents } = body;
    if (!canShareCharge || body.contactId) {
      throw new ManualFlightReviewError('Only an unbilled member flight can be shared. Reconcile any existing invoice or payment first.');
    }
    if (body.confirm !== true || body.checkedExisting !== true) {
      throw new ManualFlightReviewError('Confirm the shares and check for any existing invoice or receipt.');
    }
    if (!uuid(secondPayerId) || secondPayerId === flight.student_id || !Number.isSafeInteger(secondCents) || secondCents <= 0) {
      throw new ManualFlightReviewError('Choose a different active portal member and enter both shares.');
    }
    const quote = await makeQuote();
    if (await stringHash(quote) !== body.fingerprint || secondCents >= quote.totalCents) {
      throw new ManualFlightReviewError('The charge or shares changed. Preview the flight charge again.');
    }
    await deps.assertNoHold(flightId);
    await assertNoRecordedFlightReceipts('Reconcile the existing receipt before sharing this flight.');
    if ((await candidatesForDay(quote)).some(invoice => invoice.totalCents === quote.totalCents)) {
      throw new ManualFlightReviewError('A matching invoice already exists in Xero. Review it before sharing the charge.');
    }
    const result = await db.rpc('share_existing_flight_charge', {
      p_flight_id: flightId, p_actor: actor, p_second_payer: secondPayerId, p_second_cents: secondCents, p_quote: quote,
    });
    if (result.error?.code === 'P0001') throw new ManualFlightReviewError(result.error.message);
    dataOf(result);
    return { sharedCharge: true };
  }

  const invoiceEditAction = ['submit-flight-invoice-edit', 'approve-flight-invoice-edit', 'resume-flight-invoice-edit',
    'cancel-flight-invoice-edit'].includes(action);
  const previewInvoiceEdit = action === 'preview-flight-invoice-edit';
  if (review?.quote?.invoiceEdit && !invoiceEditAction) {
    throw new ManualFlightReviewError('Continue the saved invoice edit in Flight invoices.');
  }
  const overpaymentAction = ['preview-flight-overpayment', 'apply-flight-overpayment', 'resume-flight-overpayment', 'cancel-flight-overpayment'].includes(action);
  const assertNoOverpaymentOperation = (current: any) => {
    if (current?.quote?.overpaymentOperation) {
      throw new ManualFlightReviewError('Resume the approved overpayment correction before using other invoice actions.');
    }
  };
  if (!overpaymentAction) assertNoOverpaymentOperation(review);
  const canCorrectIssuedCharge = (current: any) => Boolean(current?.xero_invoice_id && current?.quote &&
    (current.status === 'invoiced' || (current.status === 'correction_required' && current.quote.chargeCorrection)) &&
    !approvedSplit && !current.credit_review_required && !current.quote.bookingChangeRequiresReview &&
    JSON.stringify(current.quote.basis) === JSON.stringify(currentBasis));
  const assertInvoiceEditPayer = async (quote: any) => {
    if (!quote.visitorReference) return await assertApprovedCreditPayer(quote);
    if (quote.tenantId !== tenantId || booking?.is_guest_booking !== true ||
        visitorFlightReference(booking.guest_name, aircraftName) !== quote.visitorReference ||
        (await getActivePayerContact())?.ContactID !== quote.contactId) {
      throw new ManualFlightReviewError('Verify the shared Xero contact and the visitor named on the invoice before editing.');
    }
  };
  // Reclassify an unpaid PAYG charge using the actual trial product and its
  // approved accounting. Keep the original payer, terms, references and tracking.
  const trialFlightEdit = async (current: any) => {
    const original = current.quote;
    if (!trialRateEligible(current) || !Number.isSafeInteger(body.reviewedHireCents) ||
        body.removeFuelLevy || !(await optionRows()).some(row => row.trialEdit && row.id === body.rateId)) {
      throw new ManualFlightReviewError('Select an eligible trial flight rate for an unpaid PAYG invoice.');
    }
    const next = await makeQuote(undefined, 'correction');
    if (next.contactId !== original.contactId || next.flightDate !== original.flightDate || next.levyCents ||
        !isTrialRate(next.type.name) || !clean(next.type.xero_item_code) || !deps.checkAccounting) {
      throw new ManualFlightReviewError('Check the trial rate, levy settings, payer and Xero item before editing.');
    }
    const mapping = await deps.checkAccounting(next.type);
    const base = original.levyCents ? withoutFuelLevy(original) : original;
    const [hire, ...other] = base.payload.LineItems;
    return {
      ...base, ...next, dueDate: original.dueDate, reviewedHourlyRates: undefined, hourlyHireBasis: undefined,
      payload: { ...base.payload, LineItems: [{
        ...hire, Description: flightHireDescription(next.rateName), AccountCode: mapping.accountCode,
        TaxType: mapping.taxType, ItemCode: next.type.xero_item_code,
        Quantity: next.lines.hire.quantity, UnitAmount: next.lines.hire.unitAmount,
      }, ...other] },
    };
  };
  const confirmTrialMapping = async (original: any, revised: any) => {
    if (original.rateId === revised.rateId) return;
    const type = dataOf<any>(await db.from('flight_types').select('id,name,xero_item_code,xero_account_code')
      .eq('id', revised.rateId).eq('active', true).maybeSingle());
    const line = revised.payload.LineItems[0];
    if (!type || type.name !== revised.rateName || type.xero_item_code !== line.ItemCode) {
      throw new ManualFlightReviewError('The trial flight item changed. Cancel this edit and review the rate again.');
    }
    const mapping = await deps.confirmAccounting(flight, type);
    if (mapping.accountCode !== line.AccountCode || mapping.taxType !== line.TaxType) {
      throw new ManualFlightReviewError('The trial flight accounting changed. Cancel this edit and review the mapping again.');
    }
  };
  const previewInPlaceEdit = async (current: any) => {
    if (!canEditOriginal(current)) {
      throw new ManualFlightReviewError('Check the original invoice and flight details before editing it. Existing adjustments require reconciliation in Xero.');
    }
    const quote = current.quote;
    await assertInvoiceEditPayer(quote);
    const hourlyAllowed = body.reviewedHourlyRates !== undefined && quote.reviewedHireCents == null &&
      (await optionRows()).some(option => option.id === quote.rateId && option.chargeType === 'tach');
    const proposed = body.trialFlight === true ? await trialFlightEdit(current)
      : priceIssuedFlightCorrection(flight, quote, body, hourlyAllowed);
    if (proposed.totalCents > 2_147_483_647) throw new ManualFlightReviewError('The corrected amount exceeds the invoice limit.');
    await deps.assertNoHold(flightId, current.xero_invoice_id);
    const invoice = await deps.invoice(current.xero_invoice_id);
    const plan = await planFlightInvoiceEdit(deps.request, invoice, current.xero_invoice_id, current.xero_invoice_number, quote, proposed);
    if (proposed.rateId !== quote.rateId && plan.allocations.length) {
      throw new ManualFlightReviewError('The invoice now has credit applied. Refresh from Xero before changing the rate.');
    }
    if (quote.visitorReference && plan.allocations.length) {
      throw new ManualFlightReviewError('The bookkeeper must reconcile credit on the shared visitor contact before editing the invoice.');
    }
    return { proposed, plan, fingerprint: await stringHash([quote, proposed, plan]) };
  };
  if (previewInvoiceEdit) {
    const { plan, proposed, fingerprint } = await previewInPlaceEdit(review);
    return { ...correctionSummary(review.quote, proposed, review.xero_amount_due_cents), fingerprint,
      draft: ['DRAFT', 'SUBMITTED'].includes(plan.originalStatus),
      creditCents: plan.allocations.reduce((sum, row) => sum + row.amountCents, 0) };
  }

  const correctingIssuedCharge = ['preview-issued-flight-correction', 'save-issued-flight-correction'].includes(action);
  let issuedCorrection: ReturnType<typeof priceIssuedFlightCorrection> | undefined;
  if (correctingIssuedCharge) {
    if (body.removeFuelLevy || body.trialFlight) {
      throw new ManualFlightReviewError('Use Edit the original invoice to change the levy or trial rate.');
    }
    if (!canCorrectIssuedCharge(review)) {
      throw new ManualFlightReviewError('Check the issued invoice and flight details before correcting the charge.');
    }
    const hourlyAllowed = review.quote.reviewedHireCents == null &&
      (await optionRows()).some(option => option.id === review.quote.rateId && option.chargeType === 'tach');
    issuedCorrection = priceIssuedFlightCorrection(flight, review.quote, body, hourlyAllowed);
    const fingerprint = await stringHash([review.quote, issuedCorrection]);
    if (action === 'preview-issued-flight-correction') {
      return { ...correctionSummary(review.quote, issuedCorrection, review.xero_amount_due_cents), fingerprint };
    }
    if (body.confirm !== true || body.fingerprint !== fingerprint) {
      throw new ManualFlightReviewError('Preview and confirm the corrected charge before saving it.');
    }
  }

  const assertPrepaidCoverage = async (quote: any, overrideReason?: string) => {
    if (quote.mode !== 'prepaid') return;
    const balance = await creditBalance(quote.contactId);
    if (!Number.isSafeInteger(balance.availableCents) || balance.availableCents < 0) {
      throw new ManualFlightReviewError('The available Xero credit could not be verified.');
    }
    const requiredCents = quote.creditCapCents ?? quote.totalCents;
    if (balance.availableCents >= requiredCents) return { balance };
    if (!overrideReason) {
      throw new ManualFlightReviewError('Verified Xero credit is still short. Wait for the top-up or review the PAYG rate.');
    }
    return { balance, prepaidOverride: { reason: overrideReason, availableCents: balance.availableCents, requiredCents } };
  };

  if (action === 'preview-manual-flight-credit') {
    if (!canApplyFlightAccountCredit(review)) {
      throw new ManualFlightReviewError('Review the flight invoice before allocating credit.');
    }
    await assertApprovedCreditPayer(review.quote);
    const posted = await readQuotedInvoice(review.quote, review.xero_invoice_id, review.xero_invoice_number);
    if (posted.totalCents !== review.quote.totalCents) throw new ManualFlightReviewError('The Xero invoice total changed. Reconcile it first.');
    await deps.assertNoHold(flightId, posted.invoice.InvoiceID);
    const { availableCents, creditNoteCents } = await creditBalance(review.quote.contactId);
    const required = remainingApprovedCredit(review.quote, posted.dueCents);
    return { invoiceNumber: posted.invoice.InvoiceNumber, dueCents: posted.dueCents,
      availableCents, creditNoteCents, maxCents: allowsPartialFlightCredit(review.quote)
        ? Math.min(required, availableCents) : availableCents >= required ? required : 0 };
  }

  const previewOverpayment = async (current: any) => {
    assertNoOverpaymentOperation(current);
    if (!canCorrectIssuedCharge(current) || current.quote.visitorReference || current.quote.alternatePayer || booking?.is_guest_booking ||
        current.quote.adjustments?.length || staleChargeCorrection(current)) {
      throw new ManualFlightReviewError('Review the invoice and flight details before changing this overpayment.');
    }
    const quote = current.quote;
    if (!contactLinked || linkedContactId !== quote.contactId) {
      throw new ManualFlightReviewError('The approved payer no longer matches the member’s linked Xero contact.');
    }
    const { invoice } = await readQuotedInvoice(quote, current.xero_invoice_id, current.xero_invoice_number);
    const proposal = quote.chargeCorrection?.quote;
    if (proposal) verifyManualFlightInvoiceLines(invoice, quote);
    let history: { sourceId: string; allocationId?: string } | undefined;
    if (quote.verifiedOverpaymentId) {
      history = { sourceId: quote.verifiedOverpaymentId, allocationId: quote.verifiedOverpaymentAllocationId };
    } else if (cents(invoice.AmountCredited) > 0) {
      const events = dataOf(await db.from('manual_flight_invoice_events').select('details')
        .eq('flight_log_id', flightId).eq('action', 'credit_allocation_result')
        .order('created_at', { ascending: false }).limit(1)) as any[];
      const allocations = events[0]?.details?.allocations;
      if (allocations?.length === 1 && allocations[0].kind === 'overpayment' &&
          cents(allocations[0].amount) === cents(invoice.AmountCredited)) {
        history = { sourceId: allocations[0].creditId, allocationId: allocations[0].allocationId };
      }
    }
    const date = deps.day();
    const plan = await planFlightOverpayment(deps.request, invoice, quote, proposal, history, body.targetCents, body.reason, date);
    return { plan, date, fingerprint: await stringHash([quote, plan, date]) };
  };

  if (action === 'preview-flight-overpayment') {
    await deps.assertNoHold(flightId, review?.xero_invoice_id);
    const { plan, fingerprint } = await previewOverpayment(review);
    return { ...overpaymentSummary(plan), fingerprint };
  }

  let locked: any;
  let verifiedPrepaidBalance: Awaited<ReturnType<typeof creditBalance>> | undefined;
  let releaseCreditCollection: (() => Promise<void>) | undefined;
  try {
    if (invoiceEditAction) {
      if (body.confirm !== true || !deps.lockInvoiceCollection || !review?.xero_invoice_id) {
        throw new ManualFlightReviewError('Confirm the reviewed invoice edit first.');
      }
      locked = await claim('edit-in-place', { basis: currentBasis });
      if (!canEditOriginal(locked) || locked.quote.overpaymentOperation) {
        throw new ManualFlightReviewError('The invoice review changed. Check its charge before continuing the edit.');
      }
      const original = locked.quote;
      let edit: FlightInvoiceEdit | undefined = original.invoiceEdit;
      let revised = original.chargeCorrection?.quote;
      if (action === 'cancel-flight-invoice-edit') {
        if (edit?.phase !== 'awaiting_approval' || edit.allocations.length) {
          throw new ManualFlightReviewError('Only an edit still awaiting approval with no credit reversal can be cancelled.');
        }
        const { invoiceEdit: _edit, chargeCorrection: _pending, ...quote } = original;
        await record('invoice_edit_cancelled', { editId: edit.id, invoiceId: edit.invoiceId });
        return { review: summary(await update({ status: 'invoiced', quote, last_error: null })) };
      }
      if (action !== 'submit-flight-invoice-edit') await assertInvoiceEditPayer(original);
      const releaseInvoice = await deps.lockInvoiceCollection(locked.xero_invoice_id);
      try {
        const assertClear = async () => {
          await deps.assertNoHold(flightId, locked.xero_invoice_id);
          await assertNoRecordedFlightReceipts('Reconcile the recorded payment before editing this invoice.');
        };
        await assertClear();
        const checkpoint = async (state: FlightInvoiceEdit, event: string, allocation?: unknown) => {
          await record(event, { invoiceId: state.invoiceId, editId: state.id, phase: state.phase,
            originalRate: original.rateName, revisedRate: revised.rateName,
            originalLevyCents: original.levyCents, revisedLevyCents: revised.levyCents,
            originalCents: original.totalCents, revisedCents: revised.totalCents, reason: revised.reason,
            ...(allocation ? { allocation } : {}), ...(event === 'invoice_edit_submitted' ? { allocations: state.allocations } : {}) });
          return await update({ status: 'correction_required', last_error: null,
            quote: { ...original, invoiceEdit: state, chargeCorrection: {
              quote: revised, requestedBy: state.submittedBy, requestedAt: state.submittedAt,
            } } });
        };

        if (action === 'submit-flight-invoice-edit') {
          if (edit) throw new ManualFlightReviewError('This invoice already has an edit in progress.');
          const { plan, proposed, fingerprint } = await previewInPlaceEdit(locked);
          if (body.fingerprint !== fingerprint) throw new ManualFlightReviewError('The invoice or credit changed. Preview the edit again.');
          if (plan.allocations.length) assertPosting(policy.creditEnabled, 'Flight invoice credit reversal');
          revised = proposed;
          const draft = ['DRAFT', 'SUBMITTED'].includes(plan.originalStatus);
          if (draft) {
            assertPosting(policy.postingEnabled, 'Flight invoice editing');
            await confirmTrialMapping(original, revised);
          }
          edit = { ...plan, id: crypto.randomUUID(), phase: draft ? 'applying'
            : plan.allocations.length ? 'releasing' : 'awaiting_approval',
            submittedBy: actor, submittedAt: new Date().toISOString(), released: [] };
          const saved = await checkpoint(edit, 'invoice_edit_submitted');
          if (edit.phase === 'awaiting_approval') return { review: summary(saved) };
        }
        if (!edit || !revised || edit.contactId !== original.contactId || edit.invoiceId !== locked.xero_invoice_id ||
            staleChargeCorrection(locked)) throw new ManualFlightReviewError('The saved edit or payer changed. Review it before continuing.');
        if (action === 'approve-flight-invoice-edit') {
          if (edit.phase !== 'awaiting_approval') throw new ManualFlightReviewError('Finish verifying the reversed credit before approving this edit.');
          assertPosting(policy.postingEnabled, 'Flight invoice editing');
          await confirmTrialMapping(original, revised);
          edit = { ...edit, phase: 'applying', approvedBy: actor, approvedAt: new Date().toISOString() };
          await checkpoint(edit, 'invoice_edit_approved');
        }
        if (edit.phase === 'awaiting_approval') throw new ManualFlightReviewError('An administrator must approve this saved invoice edit.');
        if (edit.phase === 'releasing') assertPosting(policy.creditEnabled, 'Flight invoice credit reversal');
        if (edit.phase === 'applying') assertPosting(policy.postingEnabled, 'Flight invoice editing');
        if (edit.phase === 'applying' && !['DRAFT', 'SUBMITTED'].includes(edit.originalStatus) && !edit.approvedBy) {
          throw new ManualFlightReviewError('An administrator must approve this saved invoice edit.');
        }
        const releaseCredit = edit.allocations.length ? await deps.lockInvoiceCollection(edit.contactId) : undefined;
        try {
          if (releaseCredit) await assertNoXeroCreditCorrection(db, edit.contactId, flightId);
          const result = await runFlightInvoiceEdit(edit, original, revised, deps.request, deps.invoice, checkpoint, assertClear);
          if (!result.completed) {
            return { review: summary(await attachInvoice(locked, result.invoice, cents(result.invoice.AmountDue), 'correction_required', {
              ...original, invoiceEdit: result.state, chargeCorrection: {
                quote: revised, requestedBy: edit.submittedBy, requestedAt: edit.submittedAt,
              },
            })) };
          }
          const { invoiceEdit: _edit, chargeCorrection: _correction, verifiedOverpaymentId: _source,
            verifiedOverpaymentAllocationId: _allocation, rootInvoiceTotalCents: _root, ...finalQuote } = revised;
          await record('invoice_edit_verified', { editId: edit.id, invoiceId: edit.invoiceId, reason: revised.reason,
            originalCents: original.totalCents, revisedCents: revised.totalCents, amountDueCents: cents(result.invoice.AmountDue),
            released: edit.allocations, approvedBy: edit.approvedBy });
          return { review: summary(await attachInvoice(locked, result.invoice, cents(result.invoice.AmountDue), 'invoiced', finalQuote)) };
        } finally {
          await releaseCredit?.().catch(console.error);
        }
      } finally {
        await releaseInvoice().catch(console.error);
      }
    }
    if (overpaymentAction) {
      if (body.confirm !== true || !deps.lockInvoiceCollection || !review?.xero_invoice_id) {
        throw new ManualFlightReviewError('Confirm the reviewed overpayment change before applying it.');
      }
      const lock = deps.lockInvoiceCollection;
      locked = await claim('refresh');
      const releaseInvoice = await lock(locked.xero_invoice_id);
      try {
        if (action === 'cancel-flight-overpayment') {
          const { overpaymentOperation, ...quote } = locked.quote;
          if (!overpaymentOperation || overpaymentOperation.pending || overpaymentOperation.completed.length) {
            throw new ManualFlightReviewError('Check and resume the Xero correction once a change may have been sent.');
          }
          await record('flight_overpayment_cancelled', { operationId: overpaymentOperation.id, invoiceId: locked.xero_invoice_id });
          return { review: summary(await update({ quote, status: quote.chargeCorrection ? 'correction_required' : 'invoiced', last_error: null })) };
        }
        await deps.assertNoHold(flightId, locked.xero_invoice_id);
        let approved: OverpaymentOperation = locked.quote?.overpaymentOperation;
        if (action === 'apply-flight-overpayment') {
          const { plan, fingerprint, date } = await previewOverpayment(locked);
          if (body.fingerprint !== fingerprint) {
            throw new ManualFlightReviewError('The Xero balance or invoice changed. Preview the overpayment again.');
          }
          approved = { ...plan, id: crypto.randomUUID(), date, dueDate: flightInvoiceDueDate(date, policy.dueDays), completed: [] };
        } else if (!approved || approved.invoiceId !== locked.xero_invoice_id || approved.contactId !== linkedContactId ||
            locked.quote.tenantId !== tenantId || staleChargeCorrection(locked) ||
            JSON.stringify(locked.quote.basis) !== JSON.stringify(currentBasis)) {
          throw new ManualFlightReviewError('The approved overpayment change or its payer has changed. Review it in Xero before continuing.');
        }
        assertPosting(policy.creditEnabled, 'Flight invoice credit allocation');
        if (approved.correctedCents !== approved.originalCents) assertPosting(policy.postingEnabled, 'Flight invoice posting');
        const releaseCredit = await lock(approved.contactId);
        try {
          await assertNoXeroCreditCorrection(db, approved.contactId, flightId);
          if (action === 'apply-flight-overpayment') {
            const verified = await previewOverpayment(locked);
            if (verified.fingerprint !== body.fingerprint) {
              throw new ManualFlightReviewError('The original overpayment changed. Preview it again.');
            }
          }
          const originalQuote = locked.quote;
          const save = async (operation: OverpaymentOperation) => {
            await record('flight_overpayment_checkpoint', {
              operationId: operation.id, sourceId: operation.sourceId, invoiceId: operation.invoiceId,
              pending: operation.pending ?? null, completed: operation.completed, documentId: operation.documentId ?? null,
            });
            await update({ status: 'correction_required', quote: { ...originalQuote, overpaymentOperation: operation }, last_error: null });
          };
          if (action === 'apply-flight-overpayment') {
            await record('flight_overpayment_approved', approved);
            await save(approved);
          }
          const result = await runFlightOverpayment(deps.request, deps.invoice, approved, save,
            () => deps.assertNoHold(flightId, approved.invoiceId));
          const { overpaymentOperation: _operation, chargeCorrection, ...quote } = originalQuote;
          if (result.adjustment) await registerAdjustment(result.adjustment);
          const corrected = result.adjustment ? {
            ...chargeCorrection.quote, adjustments: [result.adjustment], rootInvoiceTotalCents: approved.originalCents,
          } : quote;
          await record('flight_overpayment_verified', {
            operationId: approved.id, sourceId: approved.sourceId, invoiceId: approved.invoiceId,
            rootAllocationId: result.rootAllocationId, extraAllocationId: result.extraAllocationId,
            availableCents: result.availableCents, amountDueCents: result.dueCents, adjustment: result.adjustment,
          });
          return { review: summary(await attachInvoice(locked, result.invoice, result.dueCents, 'invoiced',
            { ...corrected, verifiedOverpaymentId: approved.sourceId, verifiedOverpaymentAllocationId: result.rootAllocationId })) };
        } finally {
          await releaseCredit().catch(console.error);
        }
      } finally {
        await releaseInvoice().catch(console.error);
      }
    }

    if (action === 'void-manual-flight-invoice') {
      const reason = clean(body.reason);
      if (body.confirm !== true || !uuid(body.invoiceId) || reason.length < 5 || reason.length > 500) {
        throw new ManualFlightReviewError('Confirm the invoice number and give a reason for voiding it.');
      }
      if (!deps.lockInvoiceCollection || !review?.xero_invoice_id || review.xero_invoice_id !== body.invoiceId ||
          review.quote?.tenantId !== tenantId) {
        throw new ManualFlightReviewError('Refresh the review before voiding the linked Xero invoice.');
      }
      locked = await claim('refresh');
      if (locked.xero_invoice_id !== body.invoiceId || locked.quote?.tenantId !== tenantId ||
          (!canVoidReviewedFlight(flight, locked, booking) && locked.quote?.replacement?.stage !== 'voiding') ||
          !canReplaceFlight(flight, booking, locked)) {
        throw new ManualFlightReviewError('Only an unpaid, unadjusted flight invoice can be voided here.');
      }
      const release = await deps.lockInvoiceCollection(locked.xero_invoice_id);
      try {
        await deps.assertNoHold(flightId, locked.xero_invoice_id);
        await assertNoRecordedFlightReceipts();
        let invoice = await deps.invoice(locked.xero_invoice_id);
        const matchesOriginal = (current: any) => current?.InvoiceID === locked.xero_invoice_id &&
          current.InvoiceNumber === locked.xero_invoice_number && current.Contact?.ContactID === locked.quote.contactId &&
          current.Type === 'ACCREC' && current.CurrencyCode === 'AUD' && !current.HasValidationErrors;
        if (!matchesOriginal(invoice)) {
          throw new ManualFlightReviewError('The original Xero invoice could not be verified.');
        }
        verifyVisitorInvoiceReference(invoice, locked.quote);
        const voidRequest = locked.quote.replacement ?? { stage: 'voiding', reason, requestedBy: actor, requestedAt: new Date().toISOString() };
        if (invoice.Status !== 'VOIDED') {
          assertPosting(policy.postingEnabled, 'Flight invoice changes');
          // Xero omits zero amounts on some unpaid invoices. Verify the full
          // balance and payment/credit collections as well as any amounts it returns.
          const amountPaid = cents(invoice.AmountPaid ?? 0);
          const amountCredited = cents(invoice.AmountCredited ?? 0);
          if (invoice.Status !== 'AUTHORISED' || cents(invoice.Total) !== locked.quote.totalCents ||
              cents(invoice.AmountDue) !== locked.quote.totalCents || amountPaid !== 0 || amountCredited !== 0 ||
              [invoice.Payments, invoice.CreditNotes, invoice.Prepayments, invoice.Overpayments].some(items => items?.length)) {
            throw new ManualFlightReviewError('The invoice has a payment, credit or changed balance. Reconcile it in Xero first.');
          }
          if (!locked.quote.replacement) {
            await record('invoice_void_requested', { number: invoice.InvoiceNumber, invoiceId: invoice.InvoiceID, reason });
            locked = await update({ status: 'correction_required', quote: { ...locked.quote, replacement: voidRequest }, last_error: null });
          }
          await deps.request({
            method: 'POST', path: `Invoices/${locked.xero_invoice_id}`,
            idempotencyKey: `flight-void-${locked.xero_invoice_id}`,
            body: { Invoices: [{ InvoiceID: locked.xero_invoice_id, Status: 'VOIDED' }] },
          });
          invoice = await deps.invoice(locked.xero_invoice_id);
        }
        if (!matchesOriginal(invoice) || invoice.Status !== 'VOIDED') {
          throw new ManualFlightReviewError('Xero has not confirmed the void. Check its status before preparing a replacement.');
        }
        const next = { ...locked.quote, replacement: { ...voidRequest, stage: 'voided' } };
        await record('invoice_void_verified', { invoiceId: invoice.InvoiceID, number: invoice.InvoiceNumber, reason: voidRequest.reason });
        await update({ delivery: null });
        return { review: summary(await attachInvoice(locked, invoice, 0, 'correction_required', next)) };
      } finally {
        await release().catch(console.error);
      }
    }

    if (action === 'issue-flight-replacement' || action === 'recover-flight-replacement') {
      const recovering = action === 'recover-flight-replacement';
      if (body.confirm !== true || !deps.lockInvoiceCollection || !review?.xero_invoice_id ||
          review.quote?.tenantId !== tenantId || review.xero_invoice_status !== 'VOIDED' ||
          replacement?.stage !== (recovering ? 'issuing' : 'voided') || !canReplaceFlight(flight, booking, review)) {
        throw new ManualFlightReviewError('Verify the original invoice was voided and confirm the replacement.');
      }
      const quote = recovering ? replacement.approved : await reviewedReplacementQuote();
      if (!quote || quote.tenantId !== tenantId || JSON.stringify(quote.basis) !== JSON.stringify(currentBasis) ||
          (!recovering && await stringHash([review.xero_invoice_id, quote]) !== body.fingerprint)) {
        throw new ManualFlightReviewError('The flight or billing details changed. Check the approved replacement before continuing.');
      }
      locked = recovering ? await claim('retry') : await claim('resolve', { basis: quote.basis });
      if (locked.xero_invoice_id !== review.xero_invoice_id ||
          JSON.stringify(locked.quote.replacement) !== JSON.stringify(replacement)) {
        throw new ManualFlightReviewError('This replacement changed. Refresh its review before continuing.');
      }
      const release = await deps.lockInvoiceCollection(locked.xero_invoice_id);
      try {
        await deps.assertNoHold(flightId, locked.xero_invoice_id);
        await assertNoRecordedFlightReceipts();
        const original = await deps.invoice(locked.xero_invoice_id);
        if (original?.InvoiceID !== locked.xero_invoice_id || original.InvoiceNumber !== locked.xero_invoice_number ||
            original.Contact?.ContactID !== locked.quote.contactId || original.Status !== 'VOIDED' || original.Type !== 'ACCREC' ||
            original.CurrencyCode !== 'AUD' || original.HasValidationErrors) {
          throw new ManualFlightReviewError('Confirm the original Xero invoice is voided before issuing a replacement.');
        }
        if (quote.keepApprovedCharge) {
          if (cents(original.Total) !== locked.quote.totalCents) {
            throw new ManualFlightReviewError('The original Xero total changed. Review the replacement charge.');
          }
          verifyManualFlightInvoiceLines(original, locked.quote);
        }

        let approved = quote;
        if (!recovering) {
          assertPosting(policy.postingEnabled, 'Replacement invoice posting');
          if (quote.mode === 'prepaid') await assertPrepaidCoverage(quote);
          const { accountCode, taxType, tracking } = await deps.confirmAccounting(flight, quote.type);
          const accounting = { AccountCode: accountCode, TaxType: taxType, Tracking: tracking };
          const url = new URL(flightInvoiceFields(flightId).Url);
          url.searchParams.set('replaces', original.InvoiceID);
          approved = { ...quote, payload: {
            Type: 'ACCREC', CurrencyCode: 'AUD', Contact: { ContactID: quote.contactId },
            Date: quote.flightDate, DueDate: quote.dueDate, Status: 'AUTHORISED', LineAmountTypes: 'Inclusive',
            Url: url.toString(),
            Reference: `${clean(quote.payerName).slice(0, 100)} · ${quote.flightDate} · ${aircraftName} · replaces ${original.InvoiceNumber}`.slice(0, 255),
            LineItems: [{ ...accounting, Description: flightHireDescription(quote.rateName),
              Quantity: quote.lines.hire.quantity, UnitAmount: quote.lines.hire.unitAmount,
              ...(quote.type.xero_item_code && { ItemCode: quote.type.xero_item_code }) },
            ...quote.lines.levies.map((levy: any) => ({ ...accounting, Description: `${levy.name} - ${aircraftName}`,
              Quantity: levy.quantity, UnitAmount: levy.unitAmount })), ...(quote.scholarshipLine ? [quote.scholarshipLine] : [])],
          }};
          await record('replacement_charge_approved', { originalInvoiceId: original.InvoiceID, quote: approved });
          locked = await update({
            status: 'issuing', quote: { ...locked.quote, replacement: { ...replacement, stage: 'issuing', approved } },
            approved_by: actor, approved_at: new Date().toISOString(), last_error: null,
          });
        }

        const operation = { db, tenantId, operationId: `manual-flight-replacement-${original.InvoiceID}`, request: deps.request };
        let invoice = await recoverIssuedFlightInvoice({ ...operation, readInvoice: deps.invoice, contactId: approved.contactId,
          flightDate: approved.flightDate, sourceUrl: approved.payload.Url });
        if (!invoice) {
          assertPosting(policy.postingEnabled, 'Replacement invoice posting');
          if (recovering) {
            const currentContact = await readActiveXeroContact(approved.contactId);
            if (!currentContact) throw new ManualFlightReviewError('The approved replacement contact is no longer active.');
            const { accountCode, taxType } = await deps.confirmAccounting(flight, approved.type);
            const chargeLines = approved.scholarshipLine ? approved.payload.LineItems.slice(0, -1) : approved.payload.LineItems;
            if (chargeLines.some((line: any) => line.AccountCode !== accountCode || line.TaxType !== taxType)) {
              throw new ManualFlightReviewError('The approved Xero accounting mapping changed. Review it before posting.');
            }
            if (approved.mode === 'prepaid') await assertPrepaidCoverage(approved);
            await assertScholarshipMapping(approved);
          }
          if (approved.scholarshipLine) await deps.ensureScholarshipItem?.(approved.scholarshipLine);
          invoice = await submitNumberedFlightInvoice({ ...operation, payload: approved.payload });
        }
        const verified = verifyManualFlightInvoice(invoice, approved.contactId);
        if (invoice.InvoiceID === original.InvoiceID || verified.totalCents !== approved.totalCents ||
            clean(invoice.Url) !== approved.payload.Url || clean(invoice.Reference) !== approved.payload.Reference) {
          throw new ManualFlightReviewError('The replacement invoice differs from the approved charge or original flight reference.');
        }
        verifyManualFlightInvoiceLines(invoice, approved);
        await registerAdjustment({ id: invoice.InvoiceID, kind: 'replacement', signedAmountCents: approved.totalCents });
        const next = { ...approved, replacedInvoices: [...(locked.quote.replacedInvoices ?? []), {
          id: original.InvoiceID, number: original.InvoiceNumber, reason: replacement.reason,
        }] };
        await record('replacement_invoice_verified', { originalInvoiceId: original.InvoiceID,
          invoiceId: invoice.InvoiceID, invoiceNumber: invoice.InvoiceNumber, contactId: approved.contactId, totalCents: approved.totalCents });
        return { review: summary(await attachInvoice(locked, invoice, verified.dueCents, 'invoiced', next)) };
      } finally {
        await release().catch(console.error);
      }
    }

    let reviewedExistingInvoice;
    if (action === 'approve-manual-flight-invoice') {
      if (!clean(body.existingInvoiceId)) assertPosting(policy.postingEnabled, 'Flight invoice posting');
      if (body.confirm !== true || body.checkedExisting !== true) throw new ManualFlightReviewError('Confirm the amount and check for an existing invoice or receipt.');
      if (postingBlocked(flight) || flight.xero_invoice_id || review?.xero_invoice_id) throw new ManualFlightReviewError('Reconcile the existing payment or invoice first.');
      const quote = await makeQuote(selectedInitialContact());
      if (await stringHash(quote) !== body.fingerprint) throw new ManualFlightReviewError('The billing details changed. Preview the charge again.');
      await deps.assertNoHold(flightId);
      await assertOriginalPayerNotInvoiced(quote);
      const candidates = await candidatesForDay(quote);
      const existingId = clean(body.existingInvoiceId);
      const matching = candidates.filter((invoice: any) => invoice.totalCents === quote.totalCents);
      if (existingId && (!uuid(existingId) || !matching.some((invoice: any) => invoice.id === existingId))) {
        throw new ManualFlightReviewError('Choose an existing Xero invoice for the same contact, date and amount.');
      }
      if (existingId && quote.scholarshipLine) {
        reviewedExistingInvoice = await deps.invoice(existingId);
        if (!invoiceHasFlightScholarship(reviewedExistingInvoice, quote)) {
          throw new ManualFlightReviewError('The existing Xero invoice needs the approved scholarship contribution line.');
        }
      }
      if (!existingId && matching.length) throw new ManualFlightReviewError('A Xero invoice already matches the payer, date and amount. Review and link it before creating another.');
      const overrideReason = typeof body.prepaidOverrideReason === 'string' ? body.prepaidOverrideReason.trim() : '';
      if (body.prepaidOverrideReason != null) {
        if (existingId || quote.mode !== 'prepaid') {
          throw new ManualFlightReviewError('The Pre-Paid rate override is only available when creating a new Pre-Paid invoice.');
        }
        if (overrideReason.length < 5 || overrideReason.length > 500) {
          throw new ManualFlightReviewError('Enter a reason of 5 to 500 characters for keeping the Pre-Paid rate.');
        }
      }
      const prepaid = existingId ? undefined : await assertPrepaidCoverage(quote, overrideReason);
      verifiedPrepaidBalance = prepaid?.balance;
      const { accountCode, taxType, tracking } = await deps.confirmAccounting(flight, quote.type);
      const accounting = { AccountCode: accountCode, TaxType: taxType, Tracking: tracking };
      const invoiceReference = quote.visitorReference ?? quote.alternatePayerReference;
      const payload = {
        Type: 'ACCREC', CurrencyCode: 'AUD', Contact: { ContactID: quote.contactId },
        Date: flightDate, DueDate: quote.dueDate, Status: 'AUTHORISED', LineAmountTypes: 'Inclusive',
        ...flightInvoiceFields(flightId),
        ...(invoiceReference && { Reference: invoiceReference }),
        LineItems: [{ ...accounting, Description: flightHireDescription(quote.rateName), Quantity: quote.lines.hire.quantity, UnitAmount: quote.lines.hire.unitAmount,
          ...(quote.type.xero_item_code ? { ItemCode: quote.type.xero_item_code } : {}) },
        ...quote.lines.levies.map(levy => ({ ...accounting, Description: `${levy.name} - ${aircraftName}`,
          Quantity: levy.quantity, UnitAmount: levy.unitAmount })), ...(quote.scholarshipLine ? [quote.scholarshipLine] : [])],
      };
      const snapshot = { ...quote, payload, existingId: existingId || null,
        ...(prepaid?.prepaidOverride && { prepaidOverride: prepaid.prepaidOverride }) };
      locked = await claim('approve', snapshot);
    } else if (action === 'retry-manual-flight-invoice') {
      if (body.confirm !== true) throw new ManualFlightReviewError('Confirm recovery of the approved invoice.');
      locked = await claim('retry');
    }

    if (locked) {
      const quote = locked.quote;
      if (quote.tenantId !== tenantId) throw new ManualFlightReviewError('This approval belongs to a different Xero organisation.');
      const operation = { db, tenantId, operationId, request: deps.request };
      // Previously approved payloads can still recover or post with the
      // number that was originally reserved for them.
      const legacyNumber = clean(quote.payload?.InvoiceNumber) || undefined;
      let invoice;
      if (quote.existingId) {
        invoice = reviewedExistingInvoice ?? await deps.invoice(quote.existingId);
      } else {
        invoice = await recoverIssuedFlightInvoice({
          ...operation, readInvoice: deps.invoice, contactId: quote.contactId, flightDate: quote.flightDate,
          sourceUrl: quote.payload?.Url, legacyNumber,
        });
        if (!invoice) {
          assertPosting(policy.postingEnabled, 'Flight invoice posting');
          const payerMatches = quote.visitorReference
            ? booking?.is_guest_booking === true && visitorFlightReference(booking.guest_name, aircraftName) === quote.visitorReference &&
              (await getActivePayerContact())?.ContactID === quote.contactId
            : quote.alternatePayerReference
              ? alternatePayerReference() === quote.alternatePayerReference && Boolean(await readActiveXeroContact(quote.contactId))
              : linkedContactId === quote.contactId;
          if (!payerMatches) throw new ManualFlightReviewError('The linked payer changed. Reconcile the approved invoice before retrying.');
          if (action === 'retry-manual-flight-invoice') await assertOriginalPayerNotInvoiced(quote);
          if (action === 'retry-manual-flight-invoice' && (await candidatesForDay(quote)).some((item: any) => item.totalCents === quote.totalCents)) {
            throw new ManualFlightReviewError('Another Xero invoice now matches the approved charge. Reconcile the existing invoice before retrying.');
          }
          if (action === 'retry-manual-flight-invoice' && !quote.prepaidOverride) {
            verifiedPrepaidBalance = (await assertPrepaidCoverage(quote))?.balance;
          }
          if (action === 'retry-manual-flight-invoice') await assertScholarshipMapping(quote);
          if (quote.scholarshipLine) await deps.ensureScholarshipItem?.(quote.scholarshipLine);
          await record('invoice_submission_started', legacyNumber ? { invoiceNumber: legacyNumber } : { sourceUrl: quote.payload.Url });
          invoice = legacyNumber ? (await deps.request({
            method: 'POST', path: 'Invoices?unitdp=4', idempotencyKey: operationId,
            body: { Invoices: [quote.payload] },
          }))?.Invoices?.[0] : await submitNumberedFlightInvoice({ ...operation, payload: quote.payload });
        }
      }
      verifyVisitorInvoiceReference(invoice, quote);
      if (quote.alternatePayerReference && (clean(invoice?.Url) !== flightInvoiceFields(flightId).Url ||
          clean(invoice?.Reference) !== quote.alternatePayerReference)) {
        throw new ManualFlightReviewError('The Xero invoice could not be verified against this flight’s reference.');
      }
      const verified = verifyManualFlightInvoice(invoice, quote.contactId, quote.existingId, quote.existingId ? undefined : legacyNumber);
      if (xeroFlightInvoiceDay(invoice) !== quote.flightDate) {
        throw new ManualFlightReviewError('The invoice date in Xero differs from the flight date reviewed in the portal.');
      }
      if (verified.totalCents !== quote.totalCents) throw new ManualFlightReviewError('The Xero total differs from the approved amount. Review the invoice in Xero.');
      if (!quote.existingId) verifyManualFlightInvoiceLines(invoice, quote);
      else if (!invoiceHasFlightScholarship(invoice, quote)) {
        throw new ManualFlightReviewError('The existing Xero invoice needs the approved scholarship contribution line.');
      }
      await record('invoice_confirmed', { invoiceId: invoice.InvoiceID, number: invoice.InvoiceNumber, totalCents: verified.totalCents });
      return { review: summary(await attachInvoice(locked, invoice, verified.dueCents)),
        ...(verifiedPrepaidBalance && { prepaidBalance: verifiedPrepaidBalance }) };
    }

    if (action === 'discard-stale-issued-flight-correction') {
      if (body.confirm !== true || review?.status !== 'correction_required' || !staleChargeCorrection(review)) {
        throw new ManualFlightReviewError('Only a saved proposal made before the flight details changed can be discarded here.');
      }
      // The resolve claim verifies the current flight basis under the database lock.
      locked = await claim('resolve', { basis: currentBasis });
      assertNoOverpaymentOperation(locked);
      if (!staleChargeCorrection(locked)) throw new ManualFlightReviewError('The saved correction changed. Refresh the review.');
      const { chargeCorrection, ...quote } = locked.quote;
      await record('stale_charge_correction_discarded', {
        invoiceId: locked.xero_invoice_id, previousProposal: chargeCorrection, currentBasis,
      });
      return { review: summary(await update({ quote, last_error: null })) };
    }

    if (issuedCorrection && action === 'save-issued-flight-correction') {
      if (!deps.lockInvoiceCollection) throw new ManualFlightReviewError('Invoice payment controls are unavailable.');
      locked = await claim('refresh');
      assertNoOverpaymentOperation(locked);
      if (!canCorrectIssuedCharge(locked) || locked.xero_invoice_id !== review.xero_invoice_id ||
          await stringHash([locked.quote, issuedCorrection]) !== body.fingerprint) {
        throw new ManualFlightReviewError('The original invoice review changed. Preview the correction again.');
      }
      const releaseCollection = await deps.lockInvoiceCollection(locked.xero_invoice_id);
      try {
        await deps.assertNoHold(flightId, locked.xero_invoice_id);
        const current = await readQuotedInvoice(locked.quote, locked.xero_invoice_id, locked.xero_invoice_number);
        if (current.totalCents !== (locked.quote.rootInvoiceTotalCents ?? locked.quote.totalCents)) {
          throw new ManualFlightReviewError('The original total changed in Xero. Refresh the invoice before correcting it.');
        }
        let dueCents = current.dueCents;
        for (const adjustment of locked.quote.adjustments ?? []) {
          dueCents += await readAdjustment(adjustment, locked.quote, current.invoice);
        }
        await record('issued_charge_correction_prepared', {
          invoiceId: locked.xero_invoice_id, ...correctionSummary(locked.quote, issuedCorrection, dueCents),
        });
        const updated = await update({
          status: 'correction_required', last_error: null, xero_invoice_status: current.invoice.Status,
          xero_amount_due_cents: dueCents, quote: {
            ...locked.quote,
            chargeCorrection: { quote: issuedCorrection, requestedBy: actor, requestedAt: new Date().toISOString() },
          },
        });
        return { review: summary(updated) };
      } finally {
        await releaseCollection().catch(console.error);
      }
    }

    if (action === 'deliver-manual-flight-invoice') {
      assertPosting(policy.deliveryEnabled, 'Flight invoice delivery');
      if (body.confirm !== true || !deps.prepareDelivery || review?.status !== 'invoiced' || review.quote?.mode !== 'payg' || review.quote.alternatePayer) {
        throw new ManualFlightReviewError('Approve the PAYG invoice before choosing how to send it.');
      }
      const mode = body.mode === 'stripe_link' ? 'stripe_link' : 'xero_email';
      locked = await claim('refresh');
      assertNoOverpaymentOperation(locked);
      if (locked.credit_review_required) {
        throw new ManualFlightReviewError('Reconcile the previous credit allocation before sending this invoice.');
      }
      if (locked.status !== 'invoiced' || locked.quote?.alternatePayer || locked.delivery?.status) {
        throw new ManualFlightReviewError('Check the previous delivery before sending this invoice again.');
      }
      const current = await readQuotedInvoice(locked.quote, locked.xero_invoice_id, locked.xero_invoice_number);
      if (current.totalCents !== locked.quote.totalCents || !current.dueCents || locked.quote.adjustments?.length ||
          current.invoice.Status !== 'AUTHORISED') throw new ManualFlightReviewError('Check the outstanding invoice in Xero before sending it.');
      await deps.assertNoHold(flightId, current.invoice.InvoiceID);
      if (locked.quote.visitorReference && mode !== 'stripe_link') {
        throw new ManualFlightReviewError('Use the visitor’s individual payment link or record clubhouse EFTPOS against this invoice number.');
      }
      const delivery = await deps.prepareDelivery(mode, current.invoice, flight, locked.quote);
      try {
        await update({ delivery: { mode, status: 'sending' } });
        try {
          await record('invoice_delivery_requested', { mode, invoiceId: current.invoice.InvoiceID });
          await delivery.send();
          return { review: summary(await update({ delivery: { mode, status: 'sent', sentAt: new Date().toISOString() }, last_error: null })) };
        } catch (error) {
          await update({ delivery: { mode, status: 'needs_review' } });
          throw error;
        }
      } finally {
        await delivery.release?.().catch(console.error);
      }
    }
    const operations: Record<string, string> = {
      'refresh-manual-flight-invoice': 'refresh',
      'apply-manual-flight-credit': 'credit',
      'confirm-manual-flight-credit-review': 'confirm-credit',
      'resolve-manual-flight-invoice-correction': 'resolve',
    };
    const operation = operations[action];
    if (!operation || !review?.xero_invoice_id) throw new ManualFlightReviewError('Recover or approve the invoice first.');
    if (operation !== 'refresh' && body.confirm !== true) throw new ManualFlightReviewError('Confirm this invoice action.');
    const savedCorrection = operation === 'resolve' ? review.quote?.chargeCorrection?.quote : undefined;
    if (savedCorrection && staleChargeCorrection(review)) {
      throw new ManualFlightReviewError('The logged details changed. Discard the saved proposal and review the updated flight.');
    }
    const correctionQuote = operation === 'resolve' ? savedCorrection ?? await makeQuote(undefined, 'correction') : null;
    if (correctionQuote && (review.status !== 'correction_required' ||
        (!savedCorrection && await stringHash(correctionQuote) !== body.fingerprint))) {
      throw new ManualFlightReviewError('Preview the corrected charge before confirming the Xero outcome.');
    }
    if (operation === 'credit') {
      if (!canApplyFlightAccountCredit(review)) {
        throw new ManualFlightReviewError('Only an eligible approved invoice can use account credit.');
      }
      assertPosting(policy.creditEnabled, 'Flight invoice credit allocation');
    }
    locked = await claim(operation, correctionQuote ?? undefined);
    assertNoOverpaymentOperation(locked);
    if (operation === 'credit') {
      if (!canApplyFlightAccountCredit(locked)) {
        throw new ManualFlightReviewError('Resolve the invoice review before applying credit.');
      }
      await assertApprovedCreditPayer(locked.quote);
      if (!deps.lockInvoiceCollection) throw new ManualFlightReviewError('Invoice payment controls are unavailable.');
      releaseCreditCollection = await deps.lockInvoiceCollection(locked.xero_invoice_id);
    }
    if (operation === 'resolve') {
      if (Boolean(locked.quote?.chargeCorrection) !== Boolean(savedCorrection) ||
          (savedCorrection && await stringHash(locked.quote.chargeCorrection.quote) !== await stringHash(savedCorrection))) {
        throw new ManualFlightReviewError('The saved correction changed. Refresh the review before confirming.');
      }
      if (!correctionQuote || clean(savedCorrection ? correctionQuote.reason : body.reason).length < 5) throw new ManualFlightReviewError('Record why the invoice was corrected.');
      const adjustmentReference = clean(body.adjustmentReference ?? body.adjustmentId);
      const expectedNumber = adjustmentReference && !uuid(adjustmentReference) ? adjustmentReference : undefined;
      if (savedCorrection && !adjustmentReference) {
        throw new ManualFlightReviewError('Enter the number shown on the approved Xero credit note or invoice.');
      }
      if (savedCorrection) await deps.assertNoHold(flightId, locked.xero_invoice_id);
      const original = await deps.invoice(locked.xero_invoice_id);
      let invoice = original;
      let dueCents: number;
      let corrections = [...(locked.quote.adjustments ?? [])];
      let rootInvoiceTotalCents = locked.quote.rootInvoiceTotalCents ?? locked.quote.totalCents;
      if (original?.Status === 'VOIDED') {
        if (!adjustmentReference || original.InvoiceID !== locked.xero_invoice_id || original.Contact?.ContactID !== locked.quote.contactId) {
          throw new ManualFlightReviewError('Verify the voided original invoice and provide its replacement in Xero.');
        }
        const adjustmentId = await findAdjustmentId(adjustmentReference, correctionQuote.contactId, false);
        const replacement = await readQuotedInvoice(correctionQuote, adjustmentId, expectedNumber);
        const referencesOriginal = correctionQuote.visitorReference
          ? clean(replacement.invoice.Url) === flightInvoiceFields(flightId).Url
          : clean(replacement.invoice.Reference).includes(flightId) || clean(replacement.invoice.Reference).includes(locked.xero_invoice_number);
        if (replacement.totalCents !== correctionQuote.totalCents || !referencesOriginal) {
          throw new ManualFlightReviewError(correctionQuote.visitorReference
            ? 'The replacement invoice must match the visitor, contact and corrected total, and retain the original portal flight URL.'
            : 'The replacement invoice must match the corrected contact and total and reference the original.');
        }
        verifyManualFlightInvoiceLines(replacement.invoice, correctionQuote);
        await registerAdjustment({ id: adjustmentId, kind: 'replacement', signedAmountCents: correctionQuote.totalCents });
        invoice = replacement.invoice;
        dueCents = replacement.dueCents;
        corrections = [];
        rootInvoiceTotalCents = replacement.totalCents;
      } else {
        if (correctionQuote.contactId !== locked.quote.contactId) throw new ManualFlightReviewError('Reconcile the original payer and provide a replacement invoice for the corrected payer.');
        verifyVisitorInvoiceReference(original, correctionQuote);
        const root = verifyManualFlightInvoice(original, locked.quote.contactId, locked.xero_invoice_id, locked.xero_invoice_number);
        dueCents = root.dueCents;
        const previousDelta = corrections.reduce((sum, item) => sum + Number(item.signedAmountCents), 0);
        if (adjustmentReference) {
          const delta = correctionQuote.totalCents - locked.quote.totalCents;
          if (!delta || root.totalCents !== rootInvoiceTotalCents) {
            throw new ManualFlightReviewError('Check the original and existing adjustment amounts before adding another Xero document.');
          }
          const adjustmentId = await findAdjustmentId(adjustmentReference, correctionQuote.contactId, delta < 0);
          if (corrections.some(item => item.id === adjustmentId)) throw new ManualFlightReviewError('This Xero document is already recorded for the invoice.');
          const adjustment = { id: adjustmentId, kind: delta < 0 ? 'credit_note' : 'additional_invoice', signedAmountCents: delta };
          dueCents += await readAdjustment(adjustment, correctionQuote, original, expectedNumber);
          await registerAdjustment(adjustment);
          corrections.push(adjustment);
        } else {
          if (root.totalCents + previousDelta !== correctionQuote.totalCents) {
            throw new ManualFlightReviewError('The Xero total differs from the reviewed charge. Verify the updated invoice or enter the number of the separate credit note or additional invoice.');
          }
          if (!corrections.length) verifyManualFlightInvoiceLines(original, correctionQuote);
          rootInvoiceTotalCents = root.totalCents;
        }
        for (const previous of locked.quote.adjustments ?? []) {
          dueCents += await readAdjustment(previous, correctionQuote, original);
        }
      }
      // A zero-difference reconciliation can update the flight basis while keeping
      // the verified issued lines available for a later in-place edit.
      const keepIssuedPayload = !adjustmentReference && !corrections.length && locked.quote.payload &&
        correctionQuote.rateId === locked.quote.rateId && correctionQuote.totalCents === locked.quote.totalCents;
      const resolvedQuote = { ...correctionQuote, adjustments: corrections, rootInvoiceTotalCents,
        ...(keepIssuedPayload && { payload: locked.quote.payload, dueDate: locked.quote.dueDate }) };
      await record('invoice_correction_verified', { original: locked.quote, revised: resolvedQuote, invoiceId: invoice.InvoiceID });
      return { review: summary(await attachInvoice(locked, invoice, dueCents, 'invoiced', resolvedQuote)) };
    }
    const current = await readQuotedInvoice(locked.quote, locked.xero_invoice_id, locked.xero_invoice_number,
      false, operation === 'refresh' && !locked.quote.adjustments?.length);
    const approvedTotal = locked.quote.rootInvoiceTotalCents ?? locked.quote.totalCents;
    const markAmountChanged = (posted: typeof current) => update({
      status: 'correction_required', xero_invoice_status: posted.invoice.Status, xero_amount_due_cents: posted.dueCents,
      last_error: 'The invoice amount in Xero differs from the approved amount.',
    });
    if (current.totalCents !== approvedTotal) {
      const changed = await markAmountChanged(current);
      if (operation === 'credit') throw new ManualFlightReviewError(changed.last_error);
      return { review: summary(changed) };
    }
    if (operation === 'credit') {
      const assertCurrentBalance = async (posted: typeof current) => {
        if (posted.dueCents !== body.expectedDueCents || posted.invoice.Status !== 'AUTHORISED') {
          await attachInvoice(locked, posted.invoice, posted.dueCents);
          throw new ManualFlightReviewError('The Xero invoice balance changed. Check the updated amount before applying credit.');
        }
      };
      await assertCurrentBalance(current);
      const creditLimit = remainingApprovedCredit(locked.quote, current.dueCents);
      const allowsPartialCredit = allowsPartialFlightCredit(locked.quote);
      if (!Number.isSafeInteger(body.amountCents) || body.amountCents <= 0 ||
          (allowsPartialCredit && body.amountCents > creditLimit)) {
        throw new ManualFlightReviewError('Enter a credit amount up to the current amount due and within the approved limit.');
      }
      if (locked.quote.mode === 'prepaid' && !allowsPartialCredit && body.amountCents !== creditLimit) {
        throw new ManualFlightReviewError('Prepaid credit must cover the full approved prepaid amount.');
      }
      const creditNoteCents = body.creditNoteCents ?? 0;
      if (!Number.isSafeInteger(creditNoteCents) || creditNoteCents < 0 || creditNoteCents > body.amountCents) {
        throw new ManualFlightReviewError('Enter a valid amount of credit notes to apply.');
      }
      const prepaidCents = body.amountCents - creditNoteCents;
      if (body.prepaidCents !== undefined && body.prepaidCents !== prepaidCents) {
        throw new ManualFlightReviewError('The amounts from credit notes and prepaid funds must add up to the credit you’re applying.');
      }
      await deps.assertNoHold(flightId, current.invoice.InvoiceID);
      const applied = await deps.allocateCredit(current.invoice.InvoiceID, locked.quote.contactId, body.amountCents / 100, creditNoteCents / 100, async () => {
        const latest = await readQuotedInvoice(locked.quote, current.invoice.InvoiceID, locked.xero_invoice_number);
        if (latest.totalCents !== approvedTotal) {
          const changed = await markAmountChanged(latest);
          throw new ManualFlightReviewError(changed.last_error);
        }
        await assertCurrentBalance(latest);
        await deps.assertNoHold(flightId, latest.invoice.InvoiceID);
        await update({ credit_review_required: true });
        await record('credit_allocation_approved', {
          amountCents: body.amountCents, invoiceId: current.invoice.InvoiceID,
          contactId: locked.quote.contactId, rateMode: locked.quote.mode, creditNoteCents, prepaidCents, attemptId: token,
        });
      }, async source => {
        await record('credit_source_allocated', { ...source, invoiceId: current.invoice.InvoiceID, attemptId: token });
      });
      const refreshed = await readQuotedInvoice(locked.quote, current.invoice.InvoiceID, locked.xero_invoice_number);
      const readSourceCents = (kind: 'credit_note' | 'prepaid') => applied.allocations.reduce((sum, source) => {
        const matches = kind === 'credit_note' ? source.kind === 'credit_note'
          : source.kind === 'overpayment' || source.kind === 'prepayment';
        return matches ? sum + cents(source.amount) : sum;
      }, 0);
      const verified = cents(applied.applied) === body.amountCents && refreshed.totalCents === approvedTotal &&
        refreshed.dueCents === current.dueCents - body.amountCents &&
        readSourceCents('credit_note') === creditNoteCents && readSourceCents('prepaid') === prepaidCents;
      await record('credit_allocation_result', {
        ...applied, amountDueCents: refreshed.dueCents, attemptId: token,
        ...(verified && typeof body.creditRequestId === 'string' && uuid(body.creditRequestId) && {
          creditRequestId: body.creditRequestId, invoiceId: current.invoice.InvoiceID,
          contactId: locked.quote.contactId, tenantId,
        }),
      });
      if (!verified) {
        throw new ManualFlightReviewError('The credit allocation needs reconciliation in Xero before trying again.');
      }
      await attachInvoice(locked, refreshed.invoice, refreshed.dueCents);
      return { review: summary(await update({ credit_review_required: false })),
        ...(applied.availableCreditAfter !== undefined && { prepaidBalance: {
          contactId: locked.quote.contactId, availableCents: cents(applied.availableCreditAfter),
          creditNoteCents: cents(applied.creditNoteCreditAfter ?? 0),
        } }) };
    }
    if (operation === 'confirm-credit') {
      const reason = clean(body.reason);
      if (!locked.credit_review_required || reason.length < 5 || reason.length > 500) throw new ManualFlightReviewError('Record how the previous credit allocation was reconciled in Xero.');
      await record('credit_reconciled_in_xero', { reason, amountDueCents: current.dueCents });
      await update({ credit_review_required: false });
    }
    let dueCents = current.dueCents;
    for (const adjustment of locked.quote.adjustments ?? []) dueCents += await readAdjustment(adjustment, locked.quote, current.invoice);
    return { review: summary(await attachInvoice(locked, current.invoice, dueCents, locked.status)) };
  } catch (error) {
    if (locked) {
      const message = error instanceof ManualFlightReviewError ? error.message : 'Check the Xero outcome before retrying this invoice action.';
      await update({ last_error: message }).catch(console.error);
    }
    throw error;
  } finally {
    await releaseCreditCollection?.().catch(console.error);
    if (locked) {
      const { error } = await db.from('manual_flight_invoice_reviews').update({ operation_token: null, operation_started_at: null })
        .eq('flight_log_id', flightId).eq('operation_token', token);
      if (error) console.error('Manual flight invoice release failed', error.message);
    }
  }
}
