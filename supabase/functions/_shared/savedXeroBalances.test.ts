import { assertEquals, assertRejects } from 'jsr:@std/assert';
import { listSavedBalances, presentSnapshot, readOpenBalances, syncSavedBalances } from './savedXeroBalances.ts';
import { readInvoiceWebhookEvent } from './xeroInvoiceWebhookEvents.ts';

const id = (number: number) => '00000000-0000-4000-8000-' + String(number).padStart(12, '0');
const tenant = id(1), pilot = id(2), other = id(3);
const checked = '2026-12-23T01:00:00Z';
const credit = { Contact: { ContactID: pilot }, Status: 'AUTHORISED', CurrencyCode: 'AUD', RemainingCredit: 73.49,
  Type: 'RECEIVE-OVERPAYMENT', OverpaymentID: id(4) };
const sample = {
  Overpayments: [credit],
  Prepayments: [{ ...credit, Type: 'RECEIVE-PREPAYMENT', PrepaymentID: id(5), RemainingCredit: 26.51 }],
  CreditNotes: [{ ...credit, Type: 'ACCRECCREDIT', CreditNoteID: id(6), RemainingCredit: 15 }],
  Invoices: [{ ...credit, Type: 'ACCREC', InvoiceID: id(7), AmountDue: 444 }],
};

Deno.test('bulk and individual reads preserve cents, distinguish scholarship notes, ignore suppliers and include confirmed zeros', async () => {
  const read = async (path: string) => {
    const url = new URL(path, 'https://example.invalid');
    assertEquals(url.searchParams.get('where'), 'Status=="AUTHORISED"');
    const page = Number(url.searchParams.get('page'));
    return { ...sample, Overpayments: page === 1 ? [credit] : [{ ...credit, OverpaymentID: id(8), Type: 'SPEND-OVERPAYMENT' }],
      ...(path.startsWith('Overpayments') && { pagination: { page, pageCount: 2, itemCount: 2, pageSize: 1 } }) };
  };
  const rows = await readOpenBalances(read, tenant, new Set([pilot, other]), checked, true);
  assertEquals(presentSnapshot(rows[0]), { checkedAt: checked, availableCredit: 100, overpaymentCredit: 73.49, prepaymentCredit: 26.51,
    creditNoteCredit: 15, totalCredit: 115, outstandingInvoiceTotal: 444, netBalance: -329, eligibleForPrepaid: true });
  assertEquals(presentSnapshot(rows[1]).availableCredit, 0);
  assertEquals(presentSnapshot(rows[1]).eligibleForPrepaid, false);
  assertEquals(await readOpenBalances(async path => {
    assertEquals(decodeURIComponent(path).includes(pilot), true);
    return sample;
  }, tenant, new Set([pilot]), checked), [rows[0]]);
});

Deno.test('lost pages, duplicate documents and cross-contact results cannot replace saved balances', async () => {
  const run = (over: unknown, pagination?: object) => readOpenBalances(async () =>
    ({ ...sample, Overpayments: over, pagination }), tenant, new Set([pilot]), checked);
  await assertRejects(() => run(null));
  await assertRejects(() => run([credit, credit]));
  await assertRejects(() => run([{ ...credit, Contact: { ContactID: other } }]));
  await assertRejects(() => run([credit], { page: 1, itemCount: 2, pageCount: 1 }));
  assertEquals(await run([{ ...credit, RemainingCredit: undefined }]), []);
  assertEquals(await run([{ ...credit, CurrencyCode: 'USD' }]), []);
});

Deno.test('credit webhook categories retain only routing fields and ignore suppliers and unrelated events', () => {
  const base = { resourceId: id(4), tenantId: tenant, tenantType: 'ORGANISATION', eventDateUtc: checked, eventType: 'UPDATE' };
  for (const eventCategory of ['CREDITNOTE', 'OVERPAYMENT', 'PREPAYMENT']) {
    const event = { ...base, eventCategory, data: { Reference: 'private', ContactID: pilot } };
    const parsed = readInvoiceWebhookEvent(event, checked);
    assertEquals(parsed?.payload, { resourceId: id(4), contactId: pilot });
    assertEquals(parsed?.event_id, readInvoiceWebhookEvent(event, new Date().toISOString())?.event_id);
    assertEquals(readInvoiceWebhookEvent({ ...event, tenantType: 'OTHER' }, checked), null);
  }
  assertEquals(readInvoiceWebhookEvent({ ...base, eventCategory: 'CREDITNOTE', data: { Type: 'ACCPAYCREDIT' } }, checked), null);
});

function fixture() {
  const writes: any[] = [];
  const db = {
    from(table: string) {
      const records: Record<string, unknown[]> = {
        users: [{ id: 'one', xero_contact_id: pilot }, { id: 'two', xero_contact_id: other }],
        xero_webhook_events: [1, 2].map(n => ({ id: id(n + 50), payload: { resourceId: id(4) }, event_type: 'OVERPAYMENT' })),
        xero_balance_requests: [{ contact_id: pilot, requested_at: checked }],
        xero_balance_snapshots: [],
      };
      const query: any = {
        select: () => query, eq: (key: string, value: string) => {
          if (key.endsWith('tenant_id')) assertEquals(value, tenant);
          return query;
        },
        in: () => query, order: () => query, limit: () => query, not: () => query, range: () => query, lte: () => query,
        delete: () => { writes.push([table, 'delete']); return query; },
        upsert: (rows: unknown[]) => { writes.push([table, rows]); return query; },
        update: (row: any) => { writes.push([table, row]); return query; },
        then: (resolve: (result: unknown) => void) => resolve({ data: records[table], error: null }),
      };
      return query;
    },
  };
  return { writes, db };
}

Deno.test('read-only pilot list leaves missing snapshots unknown and does not call Xero', async () => {
  const f = fixture();
  assertEquals(await listSavedBalances(f.db, tenant), [{ userId: 'one', linked: true }, { userId: 'two', linked: true }]);
  assertEquals(f.writes, []);
});

Deno.test('duplicate resource and payment notifications coalesce into one targeted refresh before acknowledgement', async () => {
  const f = fixture();
  const reads: string[] = [];
  const result = await syncSavedBalances(f.db, tenant, false, async path => { reads.push(path); return sample; });
  assertEquals(reads.length, 5);
  assertEquals(reads[0], 'Overpayments/' + id(4));
  assertEquals(reads.slice(1).every(path => path.includes(pilot) && !path.includes(other)), true);
  assertEquals(result, { sweep: false, processed: 2, refreshed: 1, skipped: 0 });
  assertEquals(f.writes[0][0], 'xero_balance_snapshots');
  assertEquals(f.writes[0][1].length, 1);
  assertEquals(f.writes[2][1].status, 'processed');
});

Deno.test('a rate limit during the last collection leaves all snapshots and queued events intact', async () => {
  const f = fixture();
  await assertRejects(() => syncSavedBalances(f.db, tenant, true, async path => {
    if (path.startsWith('Invoices')) throw Object.assign(new Error('limit'), { status: 429 });
    return sample;
  }), Error, 'limit');
  assertEquals(f.writes, []);
});

Deno.test('a scheduled sweep includes missed contacts and resets spent balances without per-member requests', async () => {
  const f = fixture();
  let reads = 0;
  const result = await syncSavedBalances(f.db, tenant, true, async () => {
    reads++;
    return { Overpayments: [], Prepayments: [], CreditNotes: [], Invoices: [] };
  });
  assertEquals(reads, 4);
  assertEquals(result.refreshed, 2);
  assertEquals(f.writes[0][1].map(presentSnapshot).map((row: any) => row.availableCredit), [0, 0]);
  assertEquals(f.writes.at(-1)[1].last_sweep, f.writes[0][1][0].checked_at);
});
