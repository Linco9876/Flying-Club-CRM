import {
  cleanFlightText as clean, flightMoneyCents as cents, isUnapprovedFlightInvoice as isDraft, ManualFlightReviewError,
  validFlightUuid as uuid, verifyManualFlightInvoice, verifyManualFlightInvoiceLines, xeroFlightInvoiceDay,
} from './manualFlightInvoiceQuote.ts';
import { withoutFuelLevy } from './issuedFlightChargeCorrection.ts';
import { verifyVisitorInvoiceReference } from './visitorFlightInvoice.ts';
import { checkPeriod, lockDateFor } from './flightOverpaymentCorrection.ts';

type Request = (args: { path: string; method?: string; body?: Record<string, unknown>; idempotencyKey?: string }) => Promise<any>;

const sources = [
  { collection: 'Overpayments', id: 'OverpaymentID' },
  { collection: 'Prepayments', id: 'PrepaymentID' },
  { collection: 'CreditNotes', id: 'CreditNoteID' },
] as const;

export type ReleasedCredit = {
  collection: typeof sources[number]['collection'];
  sourceId: string;
  allocationId: string;
  amountCents: number;
  date: string;
};

export type FlightInvoiceEditPlan = {
  invoiceId: string;
  invoiceNumber: string;
  contactId: string;
  heldContactId?: string;
  originalStatus: string;
  allocations: ReleasedCredit[];
  originalLines: string;
  lineItems: Record<string, unknown>[];
};

export type FlightInvoiceEdit = FlightInvoiceEditPlan & {
  id: string;
  phase: 'releasing' | 'awaiting_approval' | 'applying';
  submittedBy: string;
  submittedAt: string;
  approvedBy?: string;
  approvedAt?: string;
  pending?: string;
  released: string[];
};

const fail = (): never => {
  throw new ManualFlightReviewError('The invoice, lines or allocations changed in Xero. Check the live invoice before continuing.');
};
const liveRows = (value: unknown): any[] => {
  if (value == null) return [];
  if (!Array.isArray(value)) return fail();
  return value.filter(row => row?.IsDeleted !== true);
};
const dateOf = (date: unknown) => xeroFlightInvoiceDay({ Date: date });
const rounded = (n: unknown) => Math.round(Number(n) * 10000);
const tracking = (line: any) => (line.Tracking ?? []).map((item: any) => ({
  ...(uuid(item.TrackingCategoryID) ? { TrackingCategoryID: item.TrackingCategoryID } : { Name: item.Name }),
  ...(uuid(item.TrackingOptionID) ? { TrackingOptionID: item.TrackingOptionID } : { Option: item.Option }),
}));
const lineSignature = (line: any) => JSON.stringify([
  clean(line.LineItemID), clean(line.Description), clean(line.AccountCode), clean(line.TaxType),
  clean(line.ItemCode).toUpperCase(), rounded(line.Quantity), rounded(line.UnitAmount),
  rounded(line.DiscountRate ?? 0), rounded(line.DiscountAmount ?? 0),
  tracking(line).map((item: Record<string, unknown>) => JSON.stringify(item)).sort(),
]);
const linesSignature = (lines: any[]) => JSON.stringify(lines.map(lineSignature).sort());

function verifyInvoice(invoice: any, quote: any, id: string, number: string) {
  if (invoice?.CurrencyCode !== 'AUD' || cents(invoice.AmountPaid ?? 0) !== 0 || liveRows(invoice.Payments).length) {
    throw new ManualFlightReviewError('A cash or bank payment must be reconciled by the bookkeeper before editing this invoice.');
  }
  verifyVisitorInvoiceReference(invoice, quote);
  const totals = verifyManualFlightInvoice(invoice, quote.contactId, id, number, true);
  verifyManualFlightInvoiceLines(invoice, quote);
  if (totals.totalCents !== quote.totalCents) return fail();
  return totals;
}

async function invoiceAllocations(request: Request, invoice: any, contactId: string): Promise<ReleasedCredit[]> {
  const allocations: ReleasedCredit[] = [];
  for (const { collection, id } of sources) {
    const sourceIds = [...new Set(liveRows(invoice[collection]).map(row => clean(row[id])))].sort();
    if (sourceIds.length > 12 || sourceIds.some(sourceId => !uuid(sourceId))) return fail();
    for (const sourceId of sourceIds) {
      const reply = await request({ path: `${collection}/${sourceId}` });
      const source = reply?.[collection]?.[0];
      if (source?.[id] !== sourceId || source.Contact?.ContactID !== contactId || source.CurrencyCode !== 'AUD' ||
          !['AUTHORISED', 'PAID'].includes(source.Status) || source.HasValidationErrors) return fail();
      const attached = liveRows(source.Allocations).filter(row => row.Invoice?.InvoiceID === invoice.InvoiceID);
      if (!attached.length) return fail();
      for (const row of attached) {
        const allocationId = clean(row.AllocationID ?? row.AllocationId);
        const amountCents = cents(row.Amount);
        const date = dateOf(row.DateString ?? row.Date);
        if (!uuid(allocationId) || !Number.isSafeInteger(amountCents) || amountCents <= 0 || !date ||
            allocations.some(item => item.allocationId === allocationId)) return fail();
        allocations.push({ collection, sourceId, allocationId, amountCents, date });
      }
    }
  }
  const credited = allocations.reduce((sum, item) => sum + item.amountCents, 0);
  if (credited !== cents(invoice.AmountCredited ?? 0) || credited !== cents(invoice.Total) - cents(invoice.AmountDue) ||
      (isDraft(invoice.Status) && credited !== 0)) return fail();
  return allocations.sort((a, b) => a.allocationId.localeCompare(b.allocationId));
}

export async function planFlightInvoiceEdit(
  request: Request, invoice: any, id: string, number: string, original: any, revised: any,
): Promise<FlightInvoiceEditPlan> {
  verifyInvoice(invoice, original, id, number);
  const description = original.payload?.LineItems?.[0]?.Description;
  const originalLines = invoice.LineItems;
  if (!description || originalLines.filter((line: any) => line.Description === description).length !== 1 ||
      originalLines.some((line: any) => !uuid(line.LineItemID) || Number(line.DiscountRate ?? 0) !== 0 ||
        Number(line.DiscountAmount ?? 0) !== 0)) return fail();
  const allocations = await invoiceAllocations(request, invoice, original.contactId);
  checkPeriod(await lockDateFor(request), original.flightDate, ...allocations.map(item => item.date));
  const removed = new Set<string>();
  if (original.levyCents !== revised.levyCents) {
    const kept = withoutFuelLevy(original);
    if (kept.levyCents !== revised.levyCents) return fail();
    for (const item of original.payload.LineItems) {
      if (kept.payload.LineItems.includes(item)) continue;
      const matches = originalLines.filter((line: any) => line.Description === item.Description);
      if (matches.length !== 1 || Number(matches[0].Quantity) !== item.Quantity ||
          Number(matches[0].UnitAmount) !== item.UnitAmount) return fail();
      removed.add(matches[0].LineItemID);
    }
  }
  const newHire = revised.rateId !== original.rateId ? revised.payload.LineItems[0] : undefined;
  const lineItems = originalLines.filter((line: any) => !removed.has(line.LineItemID)).map((line: any) => {
    const { LineItemID, Description, ItemCode, AccountCode, TaxType } = line;
    const edited = Description === description;
    return {
      LineItemID, Description, ItemCode, AccountCode, TaxType,
      ...(edited && newHire && { Description: newHire.Description, ItemCode: newHire.ItemCode,
        AccountCode: newHire.AccountCode, TaxType: newHire.TaxType }),
      Tracking: tracking(line),
      Quantity: edited ? revised.lines.hire.quantity : Number(line.Quantity),
      UnitAmount: edited ? revised.lines.hire.unitAmount : Number(line.UnitAmount),
    };
  });
  // Validate the complete replacement before any original credit is released.
  verifyManualFlightInvoiceLines({ ...invoice, LineItems: lineItems }, revised);
  if (linesSignature(lineItems) === linesSignature(originalLines)) {
    throw new ManualFlightReviewError('The invoice lines are unchanged. Review the rate, hire or fuel levy.');
  }
  return { invoiceId: id, invoiceNumber: number, contactId: original.contactId, originalStatus: invoice.Status,
    ...(allocations.length ? { heldContactId: original.contactId } : {}),
    allocations, originalLines: linesSignature(originalLines), lineItems };
}

export async function runFlightInvoiceEdit(
  initial: FlightInvoiceEdit, original: any, revised: any, request: Request,
  readInvoice: (id: string) => Promise<any>,
  checkpoint: (state: FlightInvoiceEdit, event: string, allocation?: ReleasedCredit) => Promise<void>,
  assertClear: () => Promise<void>,
) {
  let state = initial;
  const { invoiceId, invoiceNumber, allocations, originalStatus, lineItems } = state;
  const save = async (changes: Partial<FlightInvoiceEdit>, event: string, allocation?: ReleasedCredit) => {
    state = { ...state, ...changes };
    await checkpoint(state, event, allocation);
  };
  const expectedStatus = isDraft(originalStatus) ? originalStatus : 'AUTHORISED';
  const readCurrent = async () => {
    const invoice = await readInvoice(invoiceId);
    // A changed breakdown can have the same total. Only the exact saved lines
    // identify a successful write, including recovery after a lost response.
    const revisedShape = state.phase === 'applying' && cents(invoice?.Total) === revised.totalCents &&
      Array.isArray(invoice?.LineItems) && linesSignature(invoice.LineItems) === linesSignature(lineItems);
    verifyInvoice(invoice, revisedShape ? revised : original, invoiceId, invoiceNumber);
    if (linesSignature(invoice.LineItems) !== (revisedShape ? linesSignature(lineItems) : state.originalLines) ||
        (isDraft(originalStatus) ? invoice.Status !== originalStatus :
          !['AUTHORISED', 'PAID'].includes(invoice.Status))) return fail();
    const current = await invoiceAllocations(request, invoice, state.contactId);
    const expected = allocations.filter(item => !state.released.includes(item.allocationId));
    if (current.some(item => !expected.some(prior => JSON.stringify(prior) === JSON.stringify(item))) ||
        expected.some(item => !current.some(active => active.allocationId === item.allocationId) &&
          state.pending !== item.allocationId)) return fail();
    return { invoice, current, revisedShape };
  };
  let observed = await readCurrent();
  if (state.phase === 'releasing') {
    checkPeriod(await lockDateFor(request), original.flightDate, ...allocations.map(item => item.date));
    for (const item of allocations) {
      if (state.released.includes(item.allocationId)) continue;
      if (observed.current.some(active => active.allocationId === item.allocationId)) {
        await assertClear();
        await save({ pending: item.allocationId }, 'invoice_edit_credit_release_started', item);
        await request({ method: 'DELETE', path: `${item.collection}/${item.sourceId}/Allocations/${item.allocationId}`,
          idempotencyKey: `invoice-edit-release-${state.id}-${item.allocationId}` });
        observed = await readCurrent();
      }
      if (observed.current.some(active => active.allocationId === item.allocationId)) return fail();
      await save({ pending: undefined, released: [...state.released, item.allocationId] }, 'invoice_edit_credit_released', item);
    }
    await save({ phase: 'awaiting_approval' }, 'invoice_edit_ready_for_approval');
    return { state, invoice: observed.invoice, completed: false };
  }
  if (state.phase !== 'applying' || observed.current.length || observed.invoice.Status !== expectedStatus) return fail();
  if (!observed.revisedShape) {
    checkPeriod(await lockDateFor(request), original.flightDate);
    await assertClear();
    await save({ pending: 'invoice' }, 'invoice_edit_update_started');
    await request({ method: 'POST', path: `Invoices/${invoiceId}?unitdp=4`, idempotencyKey: `invoice-edit-${state.id}`,
      body: { Invoices: [{ InvoiceID: invoiceId, Status: expectedStatus, LineAmountTypes: 'Inclusive', LineItems: lineItems }] } });
    observed = await readCurrent();
  }
  if (!observed.revisedShape || observed.current.length || observed.invoice.Status !== expectedStatus ||
      cents(observed.invoice.AmountDue) !== revised.totalCents) return fail();
  return { state, invoice: observed.invoice, completed: true };
}
