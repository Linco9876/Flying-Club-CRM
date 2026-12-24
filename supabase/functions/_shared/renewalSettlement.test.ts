import { assertEquals, assertRejects } from 'jsr:@std/assert';
import { renewalAccounting, settleRenewal } from './renewalAccounting.ts';
import { dueReference } from './renewalPolicy.ts';

// In-memory providers. Exercise the real invoice, contact lock and allocation code with no network.
function fixture(method: string, credit = 0) {
  const tenantId = crypto.randomUUID(), member = crypto.randomUUID(), contact = crypto.randomUUID();
  const period: any = {
    id: crypto.randomUUID(),
    payment_first: true,
    fee_disposition: 'invoice_required',
    membership_fee_amount: 150,
    amount_due: 150,
    xero_invoice_id: null,
  };
  const membership = {
    id: crypto.randomUUID(),
    legal_status: 'current',
    user_id: member,
    membership_class_id: crypto.randomUUID(),
  };
  const customer = { xero_tenant_id: tenantId, xero_contact_id: contact };
  const o: any = {
    id: crypto.randomUUID(),
    period_id: period.id,
    member_id: member,
    actor_id: member,
    class_id: membership.membership_class_id,
    method,
    fee: 15000,
    gift: 1000,
    credit,
    state: 'received',
    intent_id: 'pi_example',
    received_at: '2027-06-05',
  };
  const invoice: any = {
    InvoiceID: crypto.randomUUID(),
    Type: 'ACCREC',
    Status: 'AUTHORISED',
    Total: 160,
    AmountDue: 160,
    Contact: { ContactID: contact },
    CurrencyCode: 'AUD',
    Reference: dueReference(period.id),
  };
  const counters = { created: 0, allocated: 0, recorded: 0, reads: 0 };
  const source = {
    OverpaymentID: crypto.randomUUID(),
    Contact: { ContactID: contact },
    CurrencyCode: 'AUD',
    Status: 'AUTHORISED',
    Type: 'RECEIVE-OVERPAYMENT',
    RemainingCredit: 160,
  };
  const tables: Record<string, any[]> = {
    users: [customer],
    membership_financial_periods: [period],
    renewal_orders: [o],
    renewal_exits: [],
    manual_membership_credit_requests: [],
  };
  const db = {
    rpc: (rpc: string) => ({ data: rpc === 'claim_membership_invoice' }),
    from: (name: string) => {
      const rows = tables[name] ??= [];
      let matching = rows;
      let update: any;
      let single = false;
      const query: any = {
        select: () => query,
        delete: () => query,
        limit: () => query,
        upsert: () => query,
        insert: (v: any) => {
          rows.push(v);
          return query;
        },
        update: (v: any) => {
          update = v;
          return query;
        },
        single: () => {
          single = true;
          return query;
        },
        maybeSingle: () => {
          single = true;
          return query;
        },
        eq: (k: string, v: any) => {
          matching = matching.filter((r) => !(k in r) || r[k] === v);
          return query;
        },
        is: (k: string, v: any) => query.eq(k, v),
        in: () => query,
        then: (resolve: any) => {
          for (const row of matching) if (update) Object.assign(row, update);
          resolve({ data: single ? matching[0] : matching, error: null });
        },
      };
      return query;
    },
  };
  const api: any = {
    tenantId,
    getPeriod: () => ({ period: { ...period }, membership }),
    getMember: () => customer,
    invoice: () => structuredClone(invoice),
    create: () => {
      counters.created++;
      assertEquals(period.amount_due, 160);
      assertEquals(period.scholarship_contribution_amount, 10);
      Object.assign(period, {
        xero_origin_verified: true,
        xero_tenant_id: tenantId,
        xero_invoice_id: invoice.InvoiceID,
      });
      return { invoiceId: invoice.InvoiceID };
    },
    syncInvoice: () => {
      period.fee_disposition = invoice.AmountDue ? 'invoiced' : 'paid';
    },
    record: (id: string, n: number, ref: string, intent: string) => {
      assertEquals([id, ref, intent], [invoice.InvoiceID, invoice.Reference, o.intent_id]);
      invoice.AmountDue -= n;
      counters.recorded += n;
      return 'demo-payment';
    },
    request: ({ path, method, body }: any) => {
      if (method === 'PUT') {
        assertEquals(path, 'Overpayments/' + source.OverpaymentID + '/Allocations');
        const allocation = body.Allocations[0];
        invoice.AmountDue -= allocation.Amount;
        source.RemainingCredit -= allocation.Amount;
        counters.allocated += allocation.Amount;
        return { Allocations: [{ ...allocation, AllocationID: crypto.randomUUID() }] };
      }
      if (path.startsWith('Invoices/')) return { Invoices: [structuredClone(invoice)] };
      counters.reads++;
      const key = path.split('?')[0];
      return { [key]: key === 'Overpayments' ? [source] : [] };
    },
  };
  const post = (task = 'post') => settleRenewal(db, { member, order: o.id, task }, api);
  return { post, tables, counters, api, o, invoice, period, source };
}
for (
  const [method, credit] of [['bank', 0], ['bank', 7000], ['credit', 16000], ['card', 0], ['card', 7000], [
    'becs',
    0,
  ], ['becs', 7000]] as const
) {
  Deno.test(
    'Settle ' + method + ' with ' + credit + ' cents of credit once and match the $10 gift',
    async () => {
      const { post, counters, o, invoice, period } = fixture(method, credit);
      await post();
      assertEquals(o.state, method === 'bank' ? 'transfer' : 'paid');
      assertEquals(counters.allocated, credit / 100);
      assertEquals(counters.recorded, ['card', 'becs'].includes(method) ? 160 - credit / 100 : 0);
      assertEquals(invoice.AmountDue, method === 'bank' ? 160 - credit / 100 : 0);
      await assertRejects(() => post());
      assertEquals(counters.created, 1);
      if (method === 'bank') {
        assertEquals((await post('refresh')).paid, false);
        invoice.AmountDue = 0;
        assertEquals((await post('refresh')).paid, true);
      }
      assertEquals(period.fee_disposition, 'paid');
    },
  );
}
Deno.test('No invoice for unconfirmed direct debit, insufficient credit, stale fee, missing tenant or cancellation', async () => {
  for (const scenario of ['processing', 'no-intent', 'low', 'fee', 'contact', 'cancel']) {
    const f = fixture('becs', 7000);
    if (scenario === 'processing') f.o.state = 'processing';
    if (scenario === 'no-intent') f.o.intent_id = null;
    if (scenario === 'low') f.source.RemainingCredit = 69.99;
    if (scenario === 'fee') f.period.membership_fee_amount = 155;
    if (scenario === 'contact') f.api.tenantId = 'wrong';
    if (scenario === 'cancel') f.tables.renewal_exits.push({ id: 'pending exit' });
    await assertRejects(() => f.post());
    assertEquals(f.counters.created, 0);
  }
});
Deno.test('An ambiguous settlement or wrong contact is quarantined and cannot be billed twice', async () => {
  for (const action of ['mismatch', 'timeout']) {
    const f = fixture('card');
    if (action === 'mismatch') f.invoice.Contact.ContactID = 'other';
    else {f.api.record = () => {
        throw new Error('Timeout');
      };}
    await assertRejects(() => f.post());
    assertEquals(f.o.state, 'review');
    await assertRejects(() => f.post());
    assertEquals(f.counters.created, 1);
    assertEquals(f.counters.recorded, 0);
  }
});
Deno.test('No access to accounting when the rollout gate is closed', async () => {
  await assertRejects(() => renewalAccounting(null, {}, {}), Error, 'paused');
});
