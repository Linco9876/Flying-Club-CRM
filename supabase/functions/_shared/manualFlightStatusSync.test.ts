import { assertEquals, assertThrows } from 'jsr:@std/assert';
import { flightInvoiceDueDate, parseFlightInvoiceSettings, readFlightInvoicePolicy } from './manualFlightInvoicePolicy.ts';
import { compareFlightInvoiceStatus, indexXeroInvoiceBatch, syncManualFlightInvoiceStatuses } from './manualFlightStatusSync.ts';

const invoiceId = '00000000-0000-4000-8000-000000000001';
const contactId = '00000000-0000-4000-8000-000000000002';
const invoice = { InvoiceID: invoiceId, InvoiceNumber: 'BFC-FL-1', Contact: { ContactID: contactId },
  Total: 345, AmountDue: 0, Status: 'PAID', DateString: '2026-12-17', Type: 'ACCREC', CurrencyCode: 'AUD' };
const review = {
  flight_log_id: 'log-1', quote: { contactId, totalCents: 34500, flightDate: '2026-12-17', tenantId: 'tenant-1' },
  xero_invoice_id: invoiceId, xero_invoice_number: invoice.InvoiceNumber, xero_invoice_status: 'AUTHORISED',
  xero_amount_due_cents: 34500, updated_at: '2026-12-17T20:00:00Z',
};

Deno.test('process settings persist only supplied fields and payment terms use calendar days', () => {
  assertEquals(parseFlightInvoiceSettings({}), {});
  const saved = parseFlightInvoiceSettings({ manualFlightPostingEnabled: false, flightInvoiceDueDays: 14 });
  assertEquals(saved, { manual_flight_posting_enabled: false, flight_invoice_due_days: 14 });
  assertEquals(readFlightInvoicePolicy(saved), {
    postingEnabled: false, creditEnabled: true, deliveryEnabled: true, statusSyncEnabled: true, dueDays: 14,
  });
  assertEquals(flightInvoiceDueDate('2026-12-25', 14), '2027-01-08');
  for (const value of [null, -1, 91, 0.1, '7']) {
    assertThrows(() => parseFlightInvoiceSettings({ flightInvoiceDueDays: value }), Error, '0 to 90');
  }
});

Deno.test('the status check accepts verified part and full payments and holds changed invoices', () => {
  assertEquals(compareFlightInvoiceStatus(review, invoice), { status: 'PAID', dueCents: 0 });
  assertEquals(compareFlightInvoiceStatus(review, { ...invoice, Status: 'AUTHORISED', AmountDue: 100.25 }),
    { status: 'AUTHORISED', dueCents: 10025 });
  for (const update of [{ Status: 'VOIDED' }, { Total: 346 }, { Contact: { ContactID: 'different' } },
    { DateString: '2026-12-18' }, { AmountDue: 100 }]) {
    assertEquals('issue' in compareFlightInvoiceStatus(review, { ...invoice, ...update }), true);
  }
});

Deno.test('a linked draft is recognised and still checked after approval in Xero', () => {
  const savedDraft = { ...review, xero_invoice_status: 'DRAFT' };
  assertEquals(compareFlightInvoiceStatus(savedDraft, { ...invoice, Status: 'DRAFT', AmountDue: 345 }),
    { status: 'DRAFT', dueCents: 34500 });
  assertEquals(compareFlightInvoiceStatus(savedDraft, invoice), { status: 'PAID', dueCents: 0 });
  assertEquals('issue' in compareFlightInvoiceStatus(savedDraft, {
    ...invoice, Status: 'DRAFT', AmountPaid: 1, AmountDue: 344,
  }), true);
});

Deno.test('the worker projects only unchanged reviews and does not repeat a concurrent action', async () => {
  for (const concurrentlyChanged of [false, true]) {
    const draftReview = { ...review, xero_invoice_status: 'DRAFT' };
    const projections: any[] = [];
    const updates: any[] = [];
    const db = {
      from() {
        let update: Record<string, unknown> | undefined;
        let one = false;
        const chain: any = {
          select: () => chain, eq: () => chain, or: (filter: string) => {
            assertEquals(filter.includes('not.in.(DRAFT,SUBMITTED)'), false);
            return chain;
          }, not: () => chain, order: () => chain, limit: () => chain,
          update: (values: Record<string, unknown>) => { update = values; updates.push(values); return chain; },
          maybeSingle: () => { one = true; return chain; },
          then: (resolve: (value: unknown) => void) => resolve({ data: !update ? [draftReview]
            : one && !concurrentlyChanged ? { flight_log_id: review.flight_log_id } : null, error: null }),
        };
        return chain;
      },
      rpc(name: string, args: Record<string, unknown>) {
        projections.push({ name, ...args });
        return { error: null };
      },
    };
    const result = await syncManualFlightInvoiceStatuses(db, 'tenant-1', ids => {
      assertEquals(ids, [invoiceId]);
      return Promise.resolve([invoice]);
    });
    assertEquals(result, { processed: 1, refreshed: concurrentlyChanged ? 0 : 1, needsReview: 0 });
    assertEquals(projections.length, concurrentlyChanged ? 0 : 1);
    if (!concurrentlyChanged) {
      assertEquals(projections[0].name, 'project_manual_flight_invoice');
      assertEquals(projections[0].p_invoice_status, 'PAID');
      assertEquals(projections[0].p_due_cents, 0);
      assertEquals(updates.at(-1).operation_token, null);
    }
  }
});

Deno.test('invoice status batches associate by ID and reject unrelated or duplicate rows', () => {
  const secondId = '00000000-0000-4000-8000-000000000003';
  const second = { ...invoice, InvoiceID: secondId, InvoiceNumber: 'BFC-FL-2' };
  assertEquals(indexXeroInvoiceBatch([invoiceId, secondId], [second, invoice]).get(invoiceId), invoice);
  assertEquals(indexXeroInvoiceBatch([invoiceId, secondId], [invoice]).has(secondId), false);
  assertThrows(() => indexXeroInvoiceBatch([invoiceId], [second]), Error, 'unexpected');
  assertThrows(() => indexXeroInvoiceBatch([invoiceId], [invoice, invoice]), Error, 'unexpected');
  assertThrows(() => indexXeroInvoiceBatch([invoiceId], null), Error, 'did not confirm');
});
