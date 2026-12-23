import { assertEquals, assertRejects } from 'jsr:@std/assert';
import { listSharedFlightCharges, processSharedFlightCharge } from './sharedFlightChargeActions.ts';
import { hasSharedFlightBillingScope, sharedFlightInvoiceLines } from './sharedFlightBilling.ts';

const payerOne = '00000000-0000-0000-0000-000000000001';
const invoiceId = (sequence: number) => `00000000-0000-4000-8000-${String(sequence).padStart(12, '0')}`;
const payerTwo = '00000000-0000-0000-0000-000000000002';

function fixture() {
  const ctx = { connection: { tenant_id: 'club', expected_tenant_id: 'club', connection_mode: 'inventory_only',
    posting_enabled: false, scope: 'accounting.invoices accounting.payments' } };
  const shares = [payerOne, payerTwo].map((id, index) => ({
    id, flight_log_id: 'flight', payer_id: `payer-${index}`, payer_order: index + 1,
    amount_cents: index === 0 ? 17251 : 17250, credit_allocations: [],
    invoiced_by: null as string | null, operation_token: null, credit_review_required: false, xero_invoice_id: null, amount_due_cents: null,
  }));
  const members = shares.map((share, index) => ({ id: share.payer_id, is_active: true, xero_contact_id: `contact-${index}`, xero_tenant_id: 'club' }));
  const invoices: any[] = [];
  const payments: unknown[] = [];
  const operations: any[] = [];
  const calls: string[] = [];
  let loseNextInvoiceResponse = false;
  let loseNextCreditResponse = false;
  let paymentInProgress = false;
  const db = {
    from(table: string) {
      let rows: any[] = table === 'flight_charge_shares' ? shares : table === 'xero_operation_log' ? operations : members;
      let changes: Record<string, unknown> | undefined;
      const finish = () => {
        const row = rows[0];
        if (!row) return { data: null, error: null };
        if (changes) Object.assign(row, changes);
        return { data: { ...row, payer: members.find(member => member.id === row.payer_id) }, error: null };
      };
      const query = {
        select() { return query; },
        insert(value: Record<string, unknown>) {
          operations.push(value);
          rows = [value];
          return query;
        },
        update(value: Record<string, unknown>) { changes = value; return query; },
        eq(key: string, value: unknown) { rows = rows.filter(row => row[key] === value); return query; },
        neq(key: string, value: unknown) { rows = rows.filter(row => row[key] !== value); return query; },
        or() { rows = rows.filter(row => !row.operation_token); return query; },
        single: finish,
        maybeSingle: finish,
        then(resolve: (result: { data: unknown; error: null }) => void) { resolve(finish()); },
      };
      return query;
    },
  };
  const deps = {
    getFlight: () => Promise.resolve({ id: 'flight', has_shared_charge: true, calculated_cost: 345.01, start_time: '2026-12-18T02:00:00Z' }),
    getInvoice: (id: string) => Promise.resolve(invoices.find(invoice => invoice.InvoiceID === id)),
    assertNoHold: () => Promise.resolve(),
    withInvoiceLock: <T,>(_id: string, run: () => Promise<T>) => run(),
    assertInvoiceClear: () => paymentInProgress ? Promise.reject(new Error('A payment is already in progress')) : Promise.resolve(),
    creditBalance: () => Promise.resolve({ prepaidCents: 10000, noteCents: 5000 }),
    async request({ path, body, method }: { path: string; body?: Record<string, unknown>; method?: string }) {
      if (path.startsWith('Contacts/')) {
        return { Contacts: [{ ContactID: path.split('/')[1], ContactStatus: 'ACTIVE' }] };
      }
      if (method !== 'POST' && path.startsWith('Invoices?')) {
        const byNumber = decodeURIComponent(path).match(/InvoiceNumber=="([^"]+)"/)?.[1];
        return { Invoices: invoices.filter(invoice => !byNumber || invoice.InvoiceNumber === byNumber) };
      }
      const payload = (body?.Invoices as any[])[0];
      if (!payload.InvoiceNumber) assertEquals(payload.Reference, 'Flight');
      calls.push(payload.Url ?? payload.InvoiceNumber);
      const invoice = { ...payload, InvoiceID: invoiceId(invoices.length + 1),
        InvoiceNumber: payload.InvoiceNumber ?? `INV-${11651 + invoices.length}`, AmountDue: payload.Total };
      invoices.push(invoice);
      if (loseNextInvoiceResponse) {
        loseNextInvoiceResponse = false;
        throw new Error('Simulated lost invoice response');
      }
      return { Invoices: [invoice] };
    },
    makeInvoice: (_flight: any, _share: any, { contactId, shareCents, legacyNumber }: any) => Promise.resolve({
      ...(legacyNumber && { InvoiceNumber: legacyNumber }),
      Contact: { ContactID: contactId }, Total: shareCents / 100,
      Type: 'ACCREC', Status: 'AUTHORISED', CurrencyCode: 'AUD',
    }),
    allocateCredit: async (invoiceId: string, contact: string, amount: number, options: {
      creditNoteAmount: number; beforeAllocation: () => Promise<void>; onAllocation: (source: any) => Promise<void>;
    }) => {
      await options.beforeAllocation();
      payments.push([invoiceId, contact, amount, options.creditNoteAmount]);
      const invoice = invoices.find(row => row.InvoiceID === invoiceId);
      if (invoice.Contact.ContactID !== contact) throw new Error('Wrong payer contacted');
      const applied = amount;
      invoice.AmountDue = Math.round((invoice.AmountDue - applied) * 100) / 100;
      if (loseNextCreditResponse) {
        loseNextCreditResponse = false;
        throw new Error('Simulated lost credit response');
      }
      const allocation = { allocationId: 'credit-1', amount: applied };
      await options.onAllocation(allocation);
      return { applied, allocations: [allocation] };
    },
  };
  return {
    shares, invoices, payments, calls, ctx,
    loseNextInvoice() { loseNextInvoiceResponse = true; },
    loseNextCredit() { loseNextCreditResponse = true; },
    placePaymentHold() { paymentInProgress = true; },
    run: (action: string, shareId: string, expectedCents: number, confirm = true, credit?: { amountCents: number; creditNoteCents: number }) =>
      processSharedFlightCharge(db, ctx, action, { confirm, shareId, expectedCents, ...credit }, 'admin', deps),
  };
}

Deno.test('explicit invoice creation is separate for each payer and each credit uses its own contact', async () => {
  const f = fixture();
  await assertRejects(() => f.run('apply-shared-flight-credit', payerTwo, 17250), Error, 'Create this payer');
  await assertRejects(() => f.run('create-shared-flight-invoice', payerOne, 17251, false), Error, 'Confirm this action');
  await f.run('create-shared-flight-invoice', payerOne, 17251);
  assertEquals(f.calls.length, 1);
  assertEquals(f.shares[1].xero_invoice_id, null);
  assertEquals(f.payments.length, 0);
  await f.run('create-shared-flight-invoice', payerTwo, 17250);
  await f.run('create-shared-flight-invoice', payerTwo, 17250);
  assertEquals(f.calls.length, 2);
  const credited = await f.run('apply-shared-flight-credit', payerTwo, 17250);
  assertEquals(f.invoices.map(invoice => invoice.InvoiceNumber), ['INV-11651', 'INV-11652']);
  assertEquals(f.calls.map(url => new URL(url).searchParams.get('share')), [payerOne, payerTwo]);
  assertEquals(f.payments, [[invoiceId(2), 'contact-1', 100, 0]]);
  assertEquals('amountDueCents' in credited && credited.amountDueCents, 7250);
  assertEquals(f.shares[0].amount_due_cents, 17251);
});

Deno.test('shared credit preview identifies the payer, requires the reviewed balance and respects payment holds', async () => {
  const f = fixture();
  await f.run('create-shared-flight-invoice', payerTwo, 17250);
  const result = await f.run('preview-shared-flight-credit', payerTwo, 0, false);
  assertEquals('credit' in result && result.credit, { dueCents: 17250, prepaidCents: 10000, noteCents: 5000 });
  assertEquals(f.payments, []);
  const credit = { amountCents: 5500, creditNoteCents: 2000 };
  await assertRejects(() => f.run('apply-shared-flight-credit', payerTwo, 17000, true, credit), Error, 'balance changed');
  assertEquals(f.shares[1].credit_review_required, false);
  const applied = await f.run('apply-shared-flight-credit', payerTwo, 17250, true, credit);
  assertEquals('amountDueCents' in applied && applied.amountDueCents, 11750);
  assertEquals(f.payments, [[invoiceId(1), 'contact-1', 55, 20]]);
  f.placePaymentHold();
  await assertRejects(() => f.run('apply-shared-flight-credit', payerTwo, 11750, true, credit), Error, 'payment is already in progress');
  assertEquals(f.payments.length, 1);
});

Deno.test('recover a lost invoice response without a second invoice; ambiguous credit pauses retries', async () => {
  const f = fixture();
  f.loseNextInvoice();
  await assertRejects(() => f.run('create-shared-flight-invoice', payerOne, 17251), Error, 'lost invoice response');
  const recovered = await f.run('create-shared-flight-invoice', payerOne, 17251);
  assertEquals('amountDueCents' in recovered && recovered.amountDueCents, 17251);
  assertEquals(f.calls.length, 1);
  f.loseNextCredit();
  await assertRejects(() => f.run('apply-shared-flight-credit', payerOne, 17251), Error, 'lost credit response');
  await assertRejects(() => f.run('apply-shared-flight-credit', payerOne, 17251), Error, 'needs reconciliation');
  assertEquals(f.payments.length, 1);
  const refreshed = await f.run('refresh-shared-flight-invoice', payerOne, 17251);
  assertEquals('amountDueCents' in refreshed && refreshed.amountDueCents, 7251);
});

Deno.test('split levies and hire add to the original line amounts at an odd cent boundary', () => {
  const base = { totalCents: 34501, levyAmount: 15.01, flightHours: 1, levySnapshot: [{ name: 'Fuel levy', amount: 15.01, basis: 'hour' }] };
  const primary = sharedFlightInvoiceLines({ ...base, payerOrder: 1, shareCents: 17251 });
  const second = sharedFlightInvoiceLines({ ...base, payerOrder: 2, shareCents: 17250 });
  assertEquals(primary, [{ name: null, amount: 165 }, { name: 'Fuel levy', amount: 7.51 }]);
  assertEquals(second, [{ name: null, amount: 165 }, { name: 'Fuel levy', amount: 7.50 }]);
  assertEquals(hasSharedFlightBillingScope('accounting.transactions.read'), false);
  assertEquals(hasSharedFlightBillingScope('accounting.transactions'), true);
  assertEquals(hasSharedFlightBillingScope('accounting.invoices accounting.payments'), true);
});


Deno.test('a shared payer submission begun before Xero numbering keeps its reserved invoice number', async () => {
  const f = fixture();
  f.shares[0].invoiced_by = 'earlier-admin';
  const result = await f.run('create-shared-flight-invoice', payerOne, 17251);
  assertEquals(result.invoiceNumber, `BFC-FS-${payerOne}`);
  assertEquals(f.calls.length, 1);
});

Deno.test('staff shared flight listing pages whole flights with both payers', async () => {
  const flights = Array.from({ length: 13 }, (_, index) => ({ id: invoiceId(index + 400) }));
  const shares = flights.flatMap(flight => [0, 1].map((order) => ({
    id: invoiceId(Number(flight.id.slice(-3)) * 2 + order), flight_log_id: flight.id,
    xero_invoice_id: invoiceId(Number(flight.id.slice(-3)) * 2 + order + 1000), amount_due_cents: 0,
  })));
  const flightId = flights[12].id;
  const db = {
    from(table: string) {
      if (table === 'flight_logs') {
        let chosenFlight = '';
        const query = {
          select() { return query; },
          not() { return query; },
          or() { return query; },
          eq(column: string, value: string) {
            if (column === 'id') chosenFlight = value;
            return query;
          },
          order() { return query; },
          range(start: number, end: number) {
            return Promise.resolve({ data: flights.slice(start, end + 1), error: null });
          },
          then(resolve: (result: unknown) => void) {
            resolve({ data: flights.filter(flight => flight.id === chosenFlight), error: null });
          },
        };
        return query;
      }
      assertEquals(table, 'flight_charge_shares');
      let selected: string[] = [];
      const query = {
        select(columns: string) {
          assertEquals(columns.includes('xero_invoice_id'), true);
          assertEquals(columns.includes('credit_allocations'), false);
          return query;
        },
        in(column: string, values: string[]) {
          assertEquals(column, 'flight_log_id');
          selected = values;
          return query;
        },
        order() {
          return Promise.resolve({ data: shares.filter(share => selected.includes(share.flight_log_id)), error: null });
        },
      };
      return query;
    },
  };

  assertEquals(await listSharedFlightCharges(db, {}), { shares: shares.slice(0, 24), hasMore: true });
  assertEquals(await listSharedFlightCharges(db, { page: 1 }), { shares: shares.slice(24), hasMore: false });
  assertEquals(await listSharedFlightCharges(db, { page: 1, flightId }), { shares: shares.slice(24), hasMore: false });
  assertEquals(await listSharedFlightCharges(db, { flightId: invoiceId(999) }), { shares: [], hasMore: false });
  await assertRejects(() => listSharedFlightCharges(db, { flightId: 'invalid' }), Error, 'Choose a valid flight');
});
