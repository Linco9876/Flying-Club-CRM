import {
  cleanFlightText as clean, flightMoneyCents as cents, ManualFlightReviewError,
  validFlightUuid as uuid, verifyManualFlightInvoice, xeroFlightInvoiceDay,
} from './manualFlightInvoiceQuote.ts';

type Request = (args: { path: string; method?: string; body?: Record<string, unknown>; idempotencyKey?: string }) => Promise<any>;
type Step = 'document' | 'release' | 'credit-note' | 'allocate';
export type OverpaymentPlan = {
  invoiceId: string;
  invoiceNumber: string;
  contactId: string;
  sourceId: string;
  allocationId: string | null;
  originalCents: number;
  correctedCents: number;
  allocatedCents: number;
  targetCents: number;
  availableCents: number;
  dueCents: number;
  reason: string;
  line?: Record<string, unknown>;
};
export type OverpaymentOperation = OverpaymentPlan & {
  id: string;
  date: string;
  dueDate: string;
  completed: Step[];
  pending?: Step;
  documentId?: string;
  newAllocationId?: string;
  attempts?: Partial<Record<Step, number>>;
};

const reject = (message: string): never => { throw new ManualFlightReviewError(message); };
const disputed = () => reject('Xero no longer matches the verified overpayment and invoice amounts. Review the allocation in Xero before continuing.');
const rows = (value: any): any[] => Array.isArray(value) ? value : [];
const allocationId = (row: any): string => clean(row?.AllocationID ?? row?.AllocationId);
const liveRows = (value: any) => rows(value).filter(row => row.IsDeleted !== true);
const creditAmount = (rows: any[]) => rows.reduce((sum, row) => sum + cents(row.Amount ?? row.AppliedAmount), 0);
const allocationDate = (value: any) => xeroFlightInvoiceDay({ Date: value });
export const lockDateFor = async (request: Request) => {
  const organisations = (await request({ path: 'Organisation' }))?.Organisations;
  if (!Array.isArray(organisations) || organisations.length !== 1) reject('The Xero accounting period could not be verified.');
  const dates = [organisations[0].PeriodLockDate, organisations[0].EndOfYearLockDate].filter(Boolean).map(allocationDate);
  if (dates.some(date => !date)) reject('The Xero accounting period could not be verified.');
  return dates.sort().at(-1) ?? '';
};
export const checkPeriod = (lockedThrough: string | undefined, ...dates: (string | undefined)[]) => {
  if (dates.some(date => !date || (lockedThrough && date <= lockedThrough))) {
    reject('A relevant invoice or allocation date is in a locked Xero period or could not be verified. Refer this correction to the bookkeeper.');
  }
};

function verifyRoot(invoice: any, plan: Pick<OverpaymentPlan, 'invoiceId' | 'invoiceNumber' | 'contactId' | 'originalCents' | 'sourceId'>) {
  const totals = verifyManualFlightInvoice(invoice, plan.contactId, plan.invoiceId, plan.invoiceNumber);
  if (totals.totalCents !== plan.originalCents || cents(invoice.AmountPaid) !== 0 ||
      liveRows(invoice.Payments).length || liveRows(invoice.Prepayments).length ||
      liveRows(invoice.Overpayments).some(row => row.OverpaymentID !== plan.sourceId)) disputed();
  return totals;
}

async function readSource(request: Request, sourceId: string, contactId: string) {
  if (!uuid(sourceId)) return reject('Could not identify the original Xero overpayment.');
  const source = (await request({ path: `Overpayments/${sourceId}` }))?.Overpayments?.[0];
  const availableCents = cents(source?.RemainingCredit);
  if (source?.OverpaymentID !== sourceId || source.Contact?.ContactID !== contactId ||
      !['RECEIVE-OVERPAYMENT', 'AROVERPAYMENT'].includes(source.Type) ||
      !['AUTHORISED', 'PAID'].includes(source.Status) || source.CurrencyCode !== 'AUD' ||
      !Number.isSafeInteger(availableCents) || availableCents < 0 ||
      (source.Allocations != null && !Array.isArray(source.Allocations))) {
    return reject('The original overpayment could not be verified in Xero. Refer this correction to the bookkeeper.');
  }
  return { availableCents, allocations: liveRows(source.Allocations) };
}

function invoiceAllocation(allocations: any[], invoiceId: string) {
  const active = allocations.filter(row => row.Invoice?.InvoiceID === invoiceId);
  if (active.length > 1 || (active.length === 1 && (!Number.isSafeInteger(cents(active[0].Amount)) || cents(active[0].Amount) <= 0))) disputed();
  return active[0];
}

export async function planFlightOverpayment(
  request: Request, invoice: any, quote: any, proposal: any, history: { sourceId: string; allocationId?: string } | undefined,
  target: unknown, reasonInput: unknown, date: string,
): Promise<OverpaymentPlan> {
  const overpayments = liveRows(invoice?.Overpayments);
  if (overpayments.length > 1 || liveRows(invoice?.CreditNotes).length || quote.adjustments?.length) {
    reject('This invoice has multiple credit sources or an earlier Xero adjustment. Refer it to the bookkeeper.');
  }
  const reason = clean(proposal?.reason ?? reasonInput);
  if (reason.length < 5 || reason.length > 500) reject('Record the reason for changing this allocation.');
  const originalCents = quote.totalCents;
  const correctedCents = proposal?.totalCents ?? originalCents;
  const sourceId = clean(overpayments[0]?.OverpaymentID ?? history?.sourceId);
  const basic = { invoiceId: invoice.InvoiceID, invoiceNumber: invoice.InvoiceNumber, contactId: quote.contactId,
    sourceId, originalCents, correctedCents, reason };
  const root = verifyRoot(invoice, basic);
  const [source, lockedThrough] = await Promise.all([readSource(request, sourceId, quote.contactId), lockDateFor(request)]);
  const row = invoiceAllocation(source.allocations, basic.invoiceId);
  const allocatedCents = row ? cents(row.Amount) : 0;
  if (root.dueCents !== originalCents - allocatedCents || cents(invoice.AmountCredited) !== allocatedCents ||
      (allocatedCents === 0 && history?.sourceId !== sourceId)) disputed();
  checkPeriod(lockedThrough, date, xeroFlightInvoiceDay(invoice), ...(row ? [allocationDate(row.DateString ?? row.Date)] : []));
  if (proposal && (root.dueCents !== 0 || proposal.contactId !== quote.contactId)) {
    reject('To automate a charge correction, the original invoice must be fully paid from one verified overpayment.');
  }
  const targetCents = proposal ? correctedCents : target as number;
  if (!Number.isSafeInteger(targetCents) || targetCents < 0 || (!proposal && targetCents > originalCents) ||
      targetCents === allocatedCents) reject('Enter a different allocation within the invoice total.');
  if (targetCents - allocatedCents > source.availableCents) {
    reject('The original Xero overpayment does not have enough available credit for the full increase.');
  }
  const originalAllocationId = allocationId(row) || (history?.sourceId === sourceId ? history?.allocationId : '');
  if (row && targetCents <= originalCents && !uuid(originalAllocationId)) {
    reject('Xero did not return the original allocation ID, and the portal has no matching allocation on record. Refer this correction to the bookkeeper.');
  }
  const line = quote.payload?.LineItems?.[0];
  if (proposal && (!line?.AccountCode || !line.TaxType || invoice.LineAmountTypes !== 'Inclusive')) {
    reject('The original aircraft-hire account and GST mapping could not be verified.');
  }
  return {
    ...basic, allocationId: row ? originalAllocationId || null : null, allocatedCents, targetCents,
    availableCents: source.availableCents, dueCents: proposal ? 0 : originalCents - targetCents,
    ...(proposal && { line: {
      AccountCode: line.AccountCode, TaxType: line.TaxType,
      ...(line.ItemCode && { ItemCode: line.ItemCode }), ...(line.Tracking?.length && { Tracking: line.Tracking }),
      Quantity: 1, UnitAmount: Math.abs(correctedCents - originalCents) / 100,
      Description: `Aircraft hire correction for ${basic.invoiceNumber}`,
    } }),
  };
}

export async function runFlightOverpayment(
  request: Request, getInvoice: (id: string) => Promise<any>, operation: OverpaymentOperation,
  save: (operation: OverpaymentOperation) => Promise<void>, beforeWrite: () => Promise<void>,
) {
  const { invoiceId, invoiceNumber, contactId, sourceId, allocationId: originalAllocationId, date } = operation;
  const delta = operation.correctedCents - operation.originalCents;
  const reduction = delta < 0;
  const increase = delta > 0;
  const amount = increase ? delta : operation.targetCents;
  const keepOriginal = increase || !originalAllocationId;
  const steps: Step[] = [
    ...(delta ? ['document' as const] : []), ...(!keepOriginal ? ['release' as const] : []),
    ...(reduction ? ['credit-note' as const] : []), ...(amount > 0 ? ['allocate' as const] : []),
  ];
  const reference = `${invoiceNumber} / flight correction ${operation.id.replaceAll('-', '').slice(0, 16)}`;
  const collection = reduction ? 'CreditNotes' : 'Invoices';
  const idField = reduction ? 'CreditNoteID' : 'InvoiceID';
  const allocationPath = `Overpayments/${sourceId}/Allocations`;
  let state = operation;
  let lockedThrough: string | undefined;

  async function adjustment() {
    if (!delta || (!state.pending && !state.documentId && !state.completed.length)) return null;
    const result = state.documentId
      ? await request({ path: `${collection}/${state.documentId}` })
      : await request({ path: `${collection}?where=${encodeURIComponent(`Reference==${JSON.stringify(reference)}`)}` });
    if (!Array.isArray(result?.[collection]) || result[collection].length > 1) return disputed();
    const doc = result[collection][0];
    if (!doc) return state.documentId ? disputed() : null;
    if (!uuid(doc[idField]) || doc[idField] === invoiceId) return disputed();
    const full = state.documentId ? doc : (await request({ path: `${collection}/${doc[idField]}` }))[collection]?.[0];
    const line = full?.LineItems?.[0];
    if (!full || full[idField] !== doc[idField] || full.Type !== (reduction ? 'ACCRECCREDIT' : 'ACCREC') ||
        full.Reference !== reference || full.Contact?.ContactID !== contactId || full.CurrencyCode !== 'AUD' ||
        full.LineAmountTypes !== 'Inclusive' || full.HasErrors || full.HasValidationErrors ||
        !['AUTHORISED', 'PAID'].includes(full.Status) || cents(full.Total) !== Math.abs(delta) ||
        xeroFlightInvoiceDay(full) !== date || full.LineItems?.length !== 1 ||
        clean(line?.AccountCode) !== clean(operation.line?.AccountCode) || line?.TaxType !== operation.line?.TaxType ||
        clean(line?.ItemCode).toUpperCase() !== clean(operation.line?.ItemCode).toUpperCase()) return disputed();
    return full;
  }

  async function snapshot() {
    const [root, source, doc] = await Promise.all([getInvoice(invoiceId), readSource(request, sourceId, contactId), adjustment()]);
    const verified = verifyRoot(root, operation);
    const rootRow = invoiceAllocation(source.allocations, invoiceId);
    const addedRow = increase && doc ? invoiceAllocation(source.allocations, doc.InvoiceID) : null;
    const reportedRootId = allocationId(rootRow);
    const releaseStarted = state.completed.includes('release');
    const originalPresent = Boolean(rootRow && operation.allocatedCents &&
      (!reportedRootId ? !releaseStarted : reportedRootId === originalAllocationId));
    const released = Boolean(operation.allocatedCents) && !originalPresent;
    const rootAllocated = rootRow ? cents(rootRow.Amount) : 0;
    const extraAllocated = addedRow ? cents(addedRow.Amount) : 0;
    const credited = reduction && doc ? creditAmount(liveRows(doc.Allocations).filter(row => row.Invoice?.InvoiceID === invoiceId)) : 0;
    const creditNotes = liveRows(root.CreditNotes);
    const next = state.pending;
    const allowed = (step: Step) => state.completed.includes(step) || next === step;
    if ((released && (!allowed('release') || increase)) ||
        (originalPresent && rootAllocated !== operation.allocatedCents) ||
        (rootRow && !originalPresent && (increase || rootAllocated !== amount || !allowed('allocate'))) ||
        (addedRow && (extraAllocated !== amount || !allowed('allocate'))) ||
        (credited !== 0 && (!allowed('credit-note') || credited !== -delta)) ||
        (reduction && doc && (creditAmount(liveRows(doc.Allocations)) !== credited ||
          liveRows(doc.Payments).length || cents(doc.RemainingCredit) !== -delta - credited)) ||
        creditNotes.some(row => !reduction || row.CreditNoteID !== doc?.CreditNoteID) ||
        cents(root.AmountCredited) !== rootAllocated + credited ||
        verified.dueCents !== operation.originalCents - rootAllocated - credited ||
        source.availableCents !== operation.availableCents + operation.allocatedCents - rootAllocated - extraAllocated) disputed();
    if (increase && doc) {
      const extra = verifyManualFlightInvoice(doc, contactId, doc.InvoiceID);
      if (extra.dueCents !== delta - extraAllocated || cents(doc.AmountCredited) !== extraAllocated ||
          cents(doc.AmountPaid) !== 0 || liveRows(doc.CreditNotes).length || liveRows(doc.Prepayments).length ||
          liveRows(doc.Payments).length || liveRows(doc.Overpayments).some(row => row.OverpaymentID !== sourceId)) disputed();
    }
    return { root, doc, released, credited, applied: increase ? Boolean(addedRow) : Boolean(rootRow && !originalPresent),
      rootAllocationId: rootRow ? reportedRootId || (originalPresent ? originalAllocationId : state.newAllocationId) || null : null,
      extraAllocationId: addedRow ? allocationId(addedRow) || state.newAllocationId || null : null,
      availableCents: source.availableCents, dueCents: verified.dueCents,
      originalAllocationDate: originalPresent ? allocationDate(rootRow.DateString ?? rootRow.Date) : undefined };
  }

  const isComplete = (step: Step, observed: Awaited<ReturnType<typeof snapshot>>) => {
    switch (step) {
      case 'document': return Boolean(observed.doc);
      case 'release': return observed.released;
      case 'credit-note': return observed.credited === -delta;
      case 'allocate': return observed.applied;
    }
  };
  const write = async (step: Step, docId?: string) => {
    const idempotencyKey = `flight-overpayment-${operation.id}-${step}-${state.attempts?.[step] ?? 0}`;
    const allocation = (target: string, amountCents: number) => ({
      Allocations: [{ Invoice: { InvoiceID: target }, Amount: amountCents / 100, Date: date }],
    });
    switch (step) {
      case 'document':
        await request({ method: 'PUT', path: collection, idempotencyKey, body: { [collection]: [{
          Type: reduction ? 'ACCRECCREDIT' : 'ACCREC', Contact: { ContactID: contactId }, CurrencyCode: 'AUD',
          Reference: reference, Status: 'AUTHORISED', Date: date, LineAmountTypes: 'Inclusive',
          LineItems: [operation.line], ...(!reduction && { DueDate: operation.dueDate }),
        }] } });
        break;
      case 'release':
        await request({ method: 'DELETE', path: `${allocationPath}/${originalAllocationId}`, idempotencyKey });
        break;
      case 'credit-note':
        await request({ method: 'PUT', path: `CreditNotes/${docId}/Allocations`, idempotencyKey, body: allocation(invoiceId, -delta) });
        break;
      case 'allocate':
        return (await request({ method: 'PUT', path: allocationPath, idempotencyKey,
          body: allocation(increase ? docId! : invoiceId, amount) }))?.Allocations?.[0];
    }
  };

  let observed = await snapshot();
  for (const step of steps) {
    if (state.completed.includes(step)) {
      if (!isComplete(step, observed)) disputed();
      continue;
    }
    if (state.pending && state.pending !== step) disputed();
    if (!isComplete(step, observed)) {
      if (state.pending) {
        reject('Xero has not confirmed the previous request. Refresh the outcome here after checking the invoice and overpayment in Xero.');
      }
      lockedThrough ??= await lockDateFor(request);
      checkPeriod(lockedThrough, date, xeroFlightInvoiceDay(observed.root),
        ...(step === 'release' ? [observed.originalAllocationDate] : []));
      await beforeWrite();
      state = { ...state, pending: step };
      await save(state);
      try {
        const providerAllocation = await write(step, state.documentId);
        const newAllocationId = allocationId(providerAllocation);
        if (uuid(newAllocationId) && cents(providerAllocation.Amount) === amount) {
          state = { ...state, newAllocationId };
          await save(state);
        }
      } catch (error) {
        const failure = error as { xeroRequestNotSent?: boolean; status?: number };
        if (failure.xeroRequestNotSent === true || [400, 401, 403, 404, 422, 429].includes(failure.status ?? 0)) {
          state = { ...state, pending: undefined, attempts: { ...state.attempts, [step]: (state.attempts?.[step] ?? 0) + 1 } };
          await save(state);
          reject('Xero rejected this step. Check its sync log and resolve the issue before resuming.');
        }
        throw error;
      }
      observed = await snapshot();
      if (!isComplete(step, observed)) reject('Waiting for Xero to confirm the previous request. Resume to check its outcome.');
    }
    state = { ...state, pending: undefined, completed: [...state.completed, step],
      ...(step === 'document' && { documentId: observed.doc[idField] }) };
    await save(state);
  }
  if (observed.dueCents !== operation.dueCents ||
      observed.availableCents !== operation.availableCents + operation.allocatedCents - operation.targetCents) disputed();
  return { invoice: observed.root, dueCents: observed.dueCents, availableCents: observed.availableCents,
    rootAllocationId: observed.rootAllocationId, extraAllocationId: observed.extraAllocationId,
    adjustment: delta ? { id: state.documentId!, kind: reduction ? 'credit_note' : 'additional_invoice', signedAmountCents: delta } : null };
}
