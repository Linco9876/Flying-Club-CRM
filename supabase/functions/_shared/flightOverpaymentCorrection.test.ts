import { assertEquals, assertRejects } from 'jsr:@std/assert';
import { planFlightOverpayment, runFlightOverpayment, type OverpaymentOperation } from './flightOverpaymentCorrection.ts';

const rootId = 'aa83caf7-ea6f-4394-8af6-888f386bf775';
const sourceId = '293d4a80-f7d4-4492-86f3-e8e64fc049b5';
const contactId = '3a630ef3-1aec-4c19-8ff2-24de18c87083';
const oldAllocationId = 'ee61ae88-5875-418d-b67f-0d06c2295050';
const newAllocationId = 'bb61ae88-5875-418d-b67f-0d06c2295050';
const documentId = 'f48e8c28-4213-48e2-9577-2105826d00a1';
const date = '2026-12-18';
const quote = {
  totalCents: 29250, contactId,
  payload: { LineItems: [{ AccountCode: '280', TaxType: 'OUTPUT', ItemCode: 'TRAINING', Tracking: [{ Name: 'Aircraft', Option: 'VH-BIU' }] }] },
};

function xero() {
  const state = {
    originalAmount: 292.5, allocated: 292.5, extra: 0, remaining: 110, creditApplied: 0, paid: 0,
    rowId: oldAllocationId, omittedId: false, lockedThrough: '', absent: false, allocations: 0,
    document: null as any, unknownAfter: '', failBefore: '', requests: [] as string[],
  };
  const allocation = (id: string, amount: number, invoiceId: string) => ({
    ...(!state.omittedId && { AllocationID: id }), Amount: amount, Date: '2026-12-17', Invoice: { InvoiceID: invoiceId },
  });
  const invoice = (id: string) => id === rootId ? {
    InvoiceID: rootId, InvoiceNumber: 'INV-40926', Date: '2026-12-17', CurrencyCode: 'AUD', Type: 'ACCREC',
    LineAmountTypes: 'Inclusive', Contact: { ContactID: contactId },
    Status: state.originalAmount === state.allocated + state.creditApplied + state.paid ? 'PAID' : 'AUTHORISED',
    Total: state.originalAmount, AmountPaid: state.paid, AmountDue: state.originalAmount - state.allocated - state.creditApplied - state.paid,
    AmountCredited: state.allocated + state.creditApplied, Prepayments: [],
    Overpayments: state.allocated ? [{ OverpaymentID: sourceId, AppliedAmount: state.allocated }] : [],
    CreditNotes: state.creditApplied ? [{ CreditNoteID: documentId, AppliedAmount: state.creditApplied }] : [],
    Payments: state.paid ? [{ Amount: state.paid }] : [],
  } : state.document;
  const document = () => state.document?.Type === 'ACCRECCREDIT' ? {
    ...state.document, RemainingCredit: state.document.Total - state.creditApplied, Status: state.creditApplied ? 'PAID' : 'AUTHORISED',
    Allocations: state.creditApplied ? [allocation('unused', state.creditApplied, rootId)] : [],
  } : {
    ...state.document, InvoiceID: documentId, InvoiceNumber: 'INV-40927',
    AmountDue: state.document.Total - state.extra, AmountPaid: 0, AmountCredited: state.extra,
    Status: state.extra ? 'PAID' : 'AUTHORISED', Overpayments: state.extra ? [{ OverpaymentID: sourceId }] : [],
  };
  const request = async ({ path, method, body }: { path: string; method?: string; body?: Record<string, any> }) => {
    if (!method || method === 'GET') {
      if (path === 'Organisation') return { Organisations: [{ PeriodLockDate: state.lockedThrough }] };
      if (path === `Overpayments/${sourceId}`) return { Overpayments: [{
        Type: 'RECEIVE-OVERPAYMENT', CurrencyCode: 'AUD', Status: 'AUTHORISED', OverpaymentID: sourceId,
        RemainingCredit: state.remaining, Contact: { ContactID: contactId },
        Allocations: [
          ...(state.allocated ? [allocation(state.rowId, state.allocated, rootId)] : []),
          ...(state.extra ? [allocation(newAllocationId, state.extra, documentId)] : []),
        ],
      }] };
      const collection = path.split(/[?/]/)[0];
      if (state.absent || !state.document) return { [collection]: [] };
      return { [collection]: [document()] };
    }

    state.requests.push(`${method} ${path}`);
    const step = method === 'DELETE' ? 'release' : path.endsWith('/Allocations') ?
      (path.startsWith('CreditNotes') ? 'credit-note' : 'allocate') : 'document';
    if (state.failBefore === step) {
      state.failBefore = '';
      throw Object.assign(new Error('Xero validation failure'), { status: 400 });
    }
    let response: Record<string, unknown> = {};
    switch (step) {
      case 'document': {
        if (state.document) throw new Error('Duplicate adjustment');
        const posting = body?.[path][0];
        state.document = {
          ...posting, ...(path === 'CreditNotes' ? { CreditNoteID: documentId } : { InvoiceID: documentId }),
          Total: posting.LineItems[0].UnitAmount,
        };
        break;
      }
      case 'release':
        if (path !== `Overpayments/${sourceId}/Allocations/${state.rowId}` || !state.allocated) throw new Error('Duplicate deletion');
        state.remaining += state.allocated;
        state.allocated = 0;
        break;
      case 'credit-note':
        if (state.creditApplied || state.allocated) throw new Error('Invalid credit note allocation');
        state.creditApplied = body?.Allocations[0].Amount;
        break;
      case 'allocate': {
        const entry = body?.Allocations[0];
        if (entry.Invoice.InvoiceID === rootId) {
          if (state.allocated) throw new Error('Duplicate root allocation');
          state.allocated = entry.Amount;
          state.rowId = newAllocationId;
        } else {
          if (state.extra) throw new Error('Duplicate additional allocation');
          state.extra = entry.Amount;
        }
        state.allocations += 1;
        state.remaining -= entry.Amount;
        response = { Allocations: [{ AllocationID: newAllocationId, Amount: entry.Amount }] };
      }
    }
    if (state.unknownAfter === step) {
      state.unknownAfter = '';
      throw new Error('Connection closed after the change');
    }
    return response;
  };
  const plan = (total?: number, target?: number, verified = true) => planFlightOverpayment(request, invoice(rootId), quote,
    total === undefined ? undefined : { totalCents: total, contactId, reason: 'Approved corrected hire' },
    verified ? { sourceId, allocationId: state.allocated ? state.rowId : undefined } : undefined,
    target, 'Admin updated prepaid amount', date);
  const getInvoice = async (id: string) => invoice(id);
  const begin = async (total?: number, target?: number) => ({
    ...await plan(total, target), date, dueDate: date, id: '100fa8f2-0654-4bf4-97d1-81ac725c6d41', completed: [],
  });
  let current: OverpaymentOperation | undefined;
  const apply = async (operation?: OverpaymentOperation) => {
    if (operation) current = operation;
    return await runFlightOverpayment(request, getInvoice, current!, async operation => {
      current = JSON.parse(JSON.stringify(operation));
    }, async () => {});
  };
  return { state, plan, begin, apply };
}

Deno.test('lowering an issued charge returns the difference to the original overpayment', async () => {
  const ledger = xero();
  const plan = await ledger.begin(27900);
  assertEquals(ledger.state.requests, []);
  const result = await ledger.apply(plan);
  assertEquals(result.adjustment, { id: documentId, kind: 'credit_note', signedAmountCents: -1350 });
  assertEquals(result.availableCents, 12350);
  assertEquals(result.dueCents, 0);
  assertEquals(ledger.state.allocated, 279);
  assertEquals(ledger.state.document.LineItems[0].TaxType, 'OUTPUT');
  assertEquals(ledger.state.document.LineItems[0].AccountCode, '280');
  assertEquals(ledger.state.document.LineItems[0].Tracking, quote.payload.LineItems[0].Tracking);
});

Deno.test('raising the charge pays only the new invoice and keeps the original allocation', async () => {
  const ledger = xero();
  const result = await ledger.apply(await ledger.begin(32000));
  assertEquals(result.adjustment, { id: documentId, kind: 'additional_invoice', signedAmountCents: 2750 });
  assertEquals(result.availableCents, 8250);
  assertEquals(result.dueCents, 0);
  assertEquals(ledger.state.rowId, oldAllocationId);
  assertEquals(ledger.state.extra, 27.5);
  assertEquals(ledger.state.requests.length, 2);
});

Deno.test('changing allocation only leaves the invoice amount intact and can release all credit', async () => {
  const ledger = xero();
  const result = await ledger.apply(await ledger.begin(undefined, 0));
  assertEquals(result.adjustment, null);
  assertEquals(result.dueCents, 29250);
  assertEquals(result.availableCents, 40250);
  assertEquals(ledger.state.document, null);
  assertEquals(ledger.state.requests.length, 1);
  const reapplied = await ledger.apply(await ledger.begin(undefined, 15000));
  assertEquals(reapplied.availableCents, 25250);
  assertEquals(reapplied.dueCents, 14250);
  assertEquals(ledger.state.originalAmount, 292.5);
});

Deno.test('uses verified audit evidence when Xero omits allocation IDs from read responses', async () => {
  const ledger = xero();
  ledger.state.omittedId = true;
  await assertRejects(() => ledger.plan(27900, undefined, false), Error, 'original allocation ID');
  const result = await ledger.apply(await ledger.begin(27900));
  assertEquals(result.rootAllocationId, newAllocationId);
  assertEquals(result.dueCents, 0);
});

for (const step of ['document', 'release', 'credit-note', 'allocate']) {
  Deno.test(`restores the approved correction after losing the ${step} response`, async () => {
    const ledger = xero();
    ledger.state.unknownAfter = step;
    await assertRejects(async () => ledger.apply(await ledger.begin(27900)), Error, 'Connection closed');
    if (step === 'document') {
      ledger.state.absent = true;
      await assertRejects(() => ledger.apply(), Error, 'has not confirmed');
      ledger.state.absent = false;
    }
    const result = await ledger.apply();
    assertEquals(result.availableCents, 12350);
    assertEquals(ledger.state.requests.length, 4);
  });
}

Deno.test('retries a confirmed rejection and leaves the original allocation alone until a document exists', async () => {
  const ledger = xero();
  ledger.state.failBefore = 'document';
  await assertRejects(async () => ledger.apply(await ledger.begin(27900)), Error, 'Xero rejected');
  assertEquals(ledger.state.allocated, 292.5);
  await ledger.apply();
  assertEquals(ledger.state.requests.length, 5);
});

Deno.test('rejects insufficient credit, mixed payments and locked dates before sending writes', async () => {
  const ledger = xero();
  await assertRejects(() => ledger.plan(42000), Error, 'enough available credit');
  ledger.state.lockedThrough = '2026-12-17';
  await assertRejects(() => ledger.plan(28000), Error, 'locked Xero period');
  ledger.state.lockedThrough = '';
  ledger.state.paid = 10;
  ledger.state.allocated -= 10;
  await assertRejects(() => ledger.plan(28000), Error, 'no longer matches');
  assertEquals(ledger.state.requests, []);
});

Deno.test('stops if the original source balance changes after approval', async () => {
  const ledger = xero();
  const plan = await ledger.begin(27900);
  ledger.state.remaining -= 15;
  await assertRejects(() => ledger.apply(plan), Error, 'no longer matches');
  assertEquals(ledger.state.requests, []);
});
