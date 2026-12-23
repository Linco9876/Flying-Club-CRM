import { assertEquals, assertRejects } from 'jsr:@std/assert';
import { invoiceWebhookTargets, readInvoiceWebhookEvent } from './xeroInvoiceWebhookEvents.ts';
import { compareGroundInvoiceStatus, syncXeroInvoiceWebhookStatuses } from './xeroInvoiceWebhookSync.ts';

const invoiceId = '00000000-0000-4000-8000-000000000001';
const paymentId = '00000000-0000-4000-8000-000000000002';
const tenantId = '00000000-0000-4000-8000-000000000003';
const contactId = '00000000-0000-4000-8000-000000000004';
const now = '2026-12-22T01:00:00.000Z';
const payload = {
  resourceId: invoiceId, tenantId, tenantType: 'ORGANISATION', eventDateUtc: '2026-12-22T00:50:00.123',
  eventCategory: 'INVOICE', eventType: 'UPDATE',
};
const invoiceEvent = { id: 'event-a', event_type: 'INVOICE' as const, payload: { resourceId: invoiceId } };
const paymentEvent = { id: 'event-b', event_type: 'PAYMENT' as const, payload: { resourceId: paymentId } };
const approved = {
  Date: '2026-12-21', Reference: 'Ground', Contact: { ContactID: contactId }, LineAmountTypes: 'Inclusive', CurrencyCode: 'AUD',
  LineItems: [{ Quantity: 1, UnitAmount: 140, AccountCode: '280', TaxType: 'OUTPUT', ItemCode: 'GROUND' }],
};
const invoice = { ...approved, DateString: approved.Date, InvoiceID: invoiceId, InvoiceNumber: 'INV-1',
  Type: 'ACCREC', Total: 140, AmountDue: 0, Status: 'PAID' };
const session = {
  id: 'ground-log', invoice_approval: { invoice: approved }, xero_invoice_id: invoiceId, xero_invoice_number: 'INV-1',
  calculated_cost: 140, payment_status: 'pending', xero_sync_status: 'synced', xero_sync_error: null,
  xero_last_synced_at: null, updated_at: now,
};

Deno.test('invoice events use the documented resource and time and have stable replay keys', () => {
  const first = readInvoiceWebhookEvent(payload, now);
  const second = readInvoiceWebhookEvent({ ...payload, eventDateUtc: `${payload.eventDateUtc}Z` }, '2026-12-22T01:01:00Z');
  assertEquals(first?.event_id, 'INVOICE:00000000-0000-4000-8000-000000000001:UPDATE:2026-12-22T00:50:00.123Z');
  assertEquals(first?.event_id, second?.event_id);
  assertEquals(first?.payload, { resourceId: invoiceId });
  assertEquals(readInvoiceWebhookEvent({ ...payload, eventCategory: 'CONTACT' }, now), null);
  assertEquals(readInvoiceWebhookEvent({ ...payload, resourceId: 'invalid' }, now), null);
  assertEquals(readInvoiceWebhookEvent({ ...payload, eventCategory: 'PAYMENT', data: { PaymentType: 'ACCPAYPAYMENT' } }, now), null);
});

Deno.test('the payment resource resolves to its invoice and does not stand in for an invoice ID', () => {
  const payments = [{ PaymentID: paymentId, Invoice: { InvoiceID: invoiceId } }];
  assertEquals(invoiceWebhookTargets([invoiceEvent, paymentEvent], payments), [
    { id: 'event-a', invoiceId },
    { id: 'event-b', invoiceId },
  ]);
  assertEquals(invoiceWebhookTargets([paymentEvent], []), [{ id: 'event-b', invoiceId: null }]);
});

Deno.test('an issued ground invoice must match the original charge before its payment status is projected', () => {
  assertEquals(compareGroundInvoiceStatus(session, invoice), { invoiceStatus: 'PAID', paymentStatus: 'paid' });
  assertEquals(compareGroundInvoiceStatus(session, { ...invoice, AmountDue: 70, Status: 'AUTHORISED' }),
    { invoiceStatus: 'AUTHORISED', paymentStatus: 'pending' });
  for (const adjusted of [{ ...invoice, Status: 'VOIDED' }, { ...invoice, Total: 142 }, { ...invoice, DateString: '2026-12-20' }]) {
    assertEquals('issue' in compareGroundInvoiceStatus(session, adjusted), true);
  }
});

function fixture(events: any[], scheduled: boolean, share?: Record<string, unknown>, hasGroundLog = true) {
  const writes: { table: string; values: any }[] = [];
  const refreshes: any[] = [];
  const db = {
    from(table: string) {
      let values: Record<string, unknown> | undefined;
      let forEvent = false;
      const query: any = {
        upsert: (events: any[]) => { refreshes.push(...events); return { error: null }; },
        select: () => query, eq: () => query, or: () => query, not: () => query, is: () => query, gte: () => query,
        in: (key: string) => { if (key === 'xero_invoice_id') forEvent = true; return query; },
        order: () => query, limit: () => query,
        update: (changes: Record<string, unknown>) => { values = changes; writes.push({ table, values }); return query; },
        then(resolve: (result: unknown) => void) {
          const data = values ? [{ id: 'updated' }] : table === 'xero_webhook_events' ? events
            : table === 'ground_session_logs' && hasGroundLog && !share && (forEvent || scheduled) ? [session]
            : table === 'flight_charge_shares' && share && (forEvent || scheduled) ? [share] : [];
          resolve({ data, error: null });
        },
      };
      return query;
    },
  };
  return { db, writes, refreshes };
}

Deno.test('a payment and repeated invoice events are verified in a single invoice read', async () => {
  const f = fixture([invoiceEvent, paymentEvent, { ...invoiceEvent, id: 'event-c' }], true);
  const reads: string[][] = [];
  const result = await syncXeroInvoiceWebhookStatuses({
    db: f.db, tenantId, now: Date.parse(now),
    readPayments: ids => Promise.resolve(ids.map(PaymentID => ({ PaymentID, Invoice: { InvoiceID: invoiceId } }))),
    readInvoices: ids => { reads.push(ids); return Promise.resolve([invoice]); },
  });
  assertEquals(reads, [[invoiceId]]);
  assertEquals(f.refreshes.map(row => row.contact_id), [contactId]);
  assertEquals(result, { processed: 1, refreshed: 1, needsReview: 0, webhookEvents: 3 });
  assertEquals(f.writes.map(write => [write.table, write.values.payment_status ?? write.values.status]),
    [['ground_session_logs', 'paid'], ['xero_webhook_events', 'processed']]);
});

Deno.test('membership and Xero-only sales receipts refresh the payer without a linked flight or ground log', async () => {
  const directId = '00000000-0000-4000-8000-000000000005';
  const supplierId = '00000000-0000-4000-8000-000000000006';
  const supplierContact = '00000000-0000-4000-8000-000000000007';
  const f = fixture([invoiceEvent, paymentEvent, { ...invoiceEvent, id: 'supplier', payload: { resourceId: supplierId } }],
    false, undefined, false);
  const reads: string[][] = [];
  const result = await syncXeroInvoiceWebhookStatuses({
    db: f.db, tenantId, now: Date.parse(now),
    readPayments: () => Promise.resolve([{ PaymentID: paymentId, Invoice: { InvoiceID: directId } }]),
    readInvoices: ids => {
      reads.push(ids);
      return Promise.resolve([invoice, { ...invoice, InvoiceID: directId },
        { ...invoice, InvoiceID: supplierId, Type: 'ACCPAY', Contact: { ContactID: supplierContact } }]);
    },
  });
  assertEquals(reads, [[invoiceId, directId, supplierId]]);
  assertEquals(f.refreshes.map(row => row.contact_id), [contactId]);
  assertEquals(f.writes.map(write => write.table), ['xero_webhook_events']);
  assertEquals(result.webhookEvents, 3);
});

Deno.test('the periodic check still reconciles a missed event without reading payments', async () => {
  const f = fixture([], true);
  const result = await syncXeroInvoiceWebhookStatuses({
    db: f.db, tenantId, now: Date.parse(now),
    readPayments: () => Promise.reject(new Error('Unexpected payment read')),
    readInvoices: ids => { assertEquals(ids, [invoiceId]); return Promise.resolve([invoice]); },
  });
  assertEquals(result, { processed: 1, refreshed: 1, needsReview: 0, webhookEvents: 0 });
});

Deno.test('a rate-limited invoice read leaves the webhook pending and makes no billing writes', async () => {
  const f = fixture([invoiceEvent], false);
  await assertRejects(() => syncXeroInvoiceWebhookStatuses({
    db: f.db, tenantId, now: Date.parse(now),
    readPayments: () => Promise.reject(new Error('Unexpected payment read')),
    readInvoices: () => Promise.reject(Object.assign(new Error('Xero limit'), { status: 429 })),
  }), Error, 'Xero limit');
  assertEquals(f.writes, []);
});

Deno.test('a changed shared invoice is flagged for review and keeps the verified balance', async () => {
  const share = { id: 'share', xero_invoice_id: invoiceId, xero_contact_id: contactId, xero_invoice_number: 'INV-1',
    xero_invoice_status: 'PAID', amount_cents: 14000, amount_due_cents: 0, xero_status_checked_at: null };
  const f = fixture([invoiceEvent], false, share);
  const result = await syncXeroInvoiceWebhookStatuses({
    db: f.db, tenantId, now: Date.parse(now),
    readPayments: () => Promise.reject(new Error('Unexpected payment read')),
    readInvoices: () => Promise.resolve([{ ...invoice, Status: 'VOIDED' }]),
  });
  assertEquals(result, { processed: 1, refreshed: 0, needsReview: 1, webhookEvents: 1 });
  assertEquals(f.writes[0].values, { xero_invoice_status: 'NEEDS_REVIEW', xero_status_checked_at: now });
});
