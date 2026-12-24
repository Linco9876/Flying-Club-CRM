import { assert, assertEquals, assertRejects, assertStringIncludes, assertThrows } from 'jsr:@std/assert';
import {
  autoNoticeKey,
  available,
  bankEnvelope,
  businessDays,
  dueReference,
  exitAmounts,
  highlights,
  noticeAllowsCharge,
  orderFor,
  reminder,
} from './renewalPolicy.ts';
import { checkoutFields, paymentState } from './renewalStripe.ts';
import { validRenewalInvoice } from './renewalAccounting.ts';
import { letter } from './renewalMail.ts';
import { administration } from '../membership-renewals/administration.ts';
import { resolveMember } from '../membership-renewals/checkout.ts';
import { receipt } from './renewalReceipts.ts';
import { campaign, messageFor } from '../membership-renewals/campaign.ts';
const offer = {
  fee: 15000,
  prepaid: 8000,
  minimum: 100,
  methods: ['credit', 'bank', 'card', 'becs'],
  canSave: true,
};
const bank = { name: 'Example', bsb: '001111', account: '00000000', confirm: '00000000' };
const basic = { fee: 15000, credit: 8000, gift: 0, method: 'card' };
const p = {
  id: crypto.randomUUID(),
  membership_fee_amount: 150,
  scholarship_contribution_amount: 0,
  due_date: '2027-07-01',
  grace_expires_at: '2027-08-30T00:00:00Z',
};
const pref = {
  auto_renew: true,
  authority_status: 'ready',
  stripe_mode: 'live',
  consent_accepted_at: '2026-01-01',
  use_credit_first: true,
};
const settings = { renewal_reminder_days_before_due: [30, 7], overdue_reminder_days: [7, 30, 45, 55] };
Deno.test('prepaid is independent of scholarship credit and limited to funds after invoices', () => {
  assertEquals(
    available({
      overpayment_cents: 4900,
      prepayment_cents: 5100,
      credit_note_cents: 400000,
      outstanding_cents: 4000,
    }),
    6000,
  );
  assertEquals(available({ overpayment_cents: 0, prepayment_cents: 0, outstanding_cents: 0 }), 0);
  for (const v of [null, {}, { overpayment_cents: 5, prepayment_cents: 5 }]) assertEquals(available(v), null);
});
for (const method of ['card', 'becs', 'bank']) {
  Deno.test('Partial prepaid plus ' + method, () => {
    const order = orderFor({ ...basic, method, gift: 500 }, offer);
    assertEquals(order.fee + order.gift - order.credit, 7500);
    assert(!order.recurring && !order.credit_first && !order.recurring_gift);
  });
}
Deno.test('Only full verified coverage can use credit alone', () => {
  assertThrows(() => orderFor({ ...basic, method: 'credit' }, offer));
  const o = { ...offer, prepaid: 15000 };
  assertEquals(orderFor({ ...basic, method: 'credit', credit: 15000 }, o).credit, 15000);
  assertThrows(() => orderFor({ ...basic, credit: 15000 }, o));
});
Deno.test('Reject stale fees, tampered amounts, unoffered methods, credit top ups and invalid consents', () => {
  for (
    const edit of [
      { fee: 0 },
      { credit: -1 },
      { gift: 5 },
      { gift: 0.2 },
      { credit: 8001 },
      { method: 'cash' },
      { recurringGift: true },
      { creditFirst: true },
      { recurring: true, method: 'bank' },
      { gift: Infinity },
    ]
  ) {
    assertThrows(() => orderFor({ ...basic, ...edit }, offer));
  }
  assertThrows(() => orderFor({ ...basic, recurring: true }, { ...offer, canSave: false }));
  assertThrows(() => orderFor({ ...basic, gift: 100 }, { ...offer, minimum: null }));
  assertThrows(() => orderFor(basic, { ...offer, prepaid: null }));
});
Deno.test('Card and direct debit use payment mode and save only with explicit authorisation', () => {
  for (const method of ['card', 'becs']) {
    const o = { ...basic, method, period_id: p.id, id: 'order', created_at: '2027-06-01T00:00:00Z' };
    const fields = checkoutFields(o);
    assertEquals(fields.get('mode'), 'payment');
    assertEquals(fields.get('line_items[0][price_data][unit_amount]'), '7000');
    assertEquals(fields.get('payment_method_types[0]'), method === 'card' ? 'card' : 'au_becs_debit');
    assert(!fields.has('payment_intent_data[setup_future_usage]'));
    assertEquals(
      checkoutFields({ ...o, recurring: true }).get('payment_intent_data[setup_future_usage]'),
      'off_session',
    );
  }
});
Deno.test('Confirm intent, currency, amount, mode and order before posting. Delayed debit remains pending', () => {
  const o = { ...basic, id: 'order' };
  const intent = {
    id: 'pi_1',
    metadata: { renewal_order: 'order' },
    status: 'succeeded',
    livemode: true,
    currency: 'aud',
    amount: 7000,
    amount_received: 7000,
  };
  assertEquals(paymentState(o, intent), 'received');
  assertEquals(paymentState(o, { ...intent, status: 'processing' }), 'processing');
  assertEquals(paymentState(o, { ...intent, status: 'requires_payment_method' }), 'failed');
  for (
    const edit of [{ metadata: {} }, { livemode: false }, { currency: 'usd' }, { amount: 7200 }, {
      amount_received: 0,
    }, { id: null }]
  ) assertEquals(paymentState(o, { ...intent, ...edit }), 'review');
});
Deno.test('An unrelated invoice cannot be marked paid', () => {
  const invoice = {
    Type: 'ACCREC',
    Contact: { ContactID: 'c' },
    InvoiceID: 'i',
    Status: 'AUTHORISED',
    Reference: dueReference(p.id),
    Total: 150,
    AmountDue: 150,
    CurrencyCode: 'AUD',
  };
  assert(validRenewalInvoice(invoice, 'c', 15000, invoice.Reference));
  for (
    const edit of [{ Contact: {} }, { Type: 'ACCPAY' }, { Total: 151 }, { Status: 'VOIDED' }, {
      CurrencyCode: 'USD',
    }, { Reference: 'Other' }]
  ) assert(!validRenewalInvoice({ ...invoice, ...edit }, 'c', 15000, invoice.Reference));
});
Deno.test('Allocation or refund must equal verified, unrestricted balance and donation requires separate confirmation', () => {
  assertEquals(exitAmounts({ available: 0, donation: 0 }, 0).status, 'complete');
  assertEquals(exitAmounts({ available: 0, donation: 0 }, null).status, 'review');
  const x = { available: 10000, bank, giftConsent: true, donation: 3000 };
  assertEquals(exitAmounts(x, 10000).refund, 7000);
  assertEquals(exitAmounts({ ...x, donation: 0 }, 10000).refund, 10000);
  assertEquals(exitAmounts({ ...x, donation: 10000, bank: null }, 10000).refund, 0);
  assertThrows(() => exitAmounts(x, 9000));
  for (
    const edit of [{ donation: -1 }, { giftConsent: false }, { donation: 10001 }, { bank: null }, {
      bank: { ...bank, confirm: '123456' },
    }, { bank: { ...bank, bsb: 'abc' } }]
  ) assertThrows(() => exitAmounts({ ...x, ...edit }, 10000));
  assertEquals(businessDays('2027-07-02'), '2027-07-16');
});
Deno.test('Sealed bank details are unique, bound to the membership and never include the repeat field', async () => {
  const key = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
  const sealed = await bankEnvelope('a', bank, false, key);
  assert(!sealed.includes(bank.account));
  assert(sealed !== await bankEnvelope('a', bank, false, key));
  assertEquals(await bankEnvelope('a', sealed, true, key), {
    name: bank.name,
    bsb: bank.bsb,
    account: bank.account,
  });
  await assertRejects(() => bankEnvelope('b', sealed, true, key));
});
Deno.test('2027 always skips statistics. Only real positive flying appears starting the selected year', () => {
  const flight = { flight_duration: 1.2, aircraft_id: 'plane', landings: 2 };
  assertEquals(highlights(null, '2029-07-01', [flight]), undefined);
  assertEquals(highlights(2027, '2027-07-01', [flight]), undefined);
  assertEquals(
    highlights(2028, '2028-07-01', [{ ...flight, is_test_mode: true }, { ...flight, flight_duration: 0 }, {
      flight_duration: 3,
    }]),
    undefined,
  );
  assertEquals(highlights(2028, '2028-07-01', [flight, flight, { ...flight, aircraft_id: 'other' }]), {
    hours: 3.6,
    aircraft: 2,
    landings: 6,
  });
});
Deno.test('Reminder timing and advance notice cannot be reused on changed fees, consent or bounced email', () => {
  assertEquals(reminder('2027-06-01', p, settings, false, false).key, 'upcoming-30');
  assertEquals(reminder('2027-06-17', p, settings, true, false).key, 'notice');
  assertEquals(reminder('2027-06-12', p, settings, false, true).key, 'abandoned');
  assertEquals(reminder('2027-06-24', p, settings, false, true).key, 'upcoming-7');
  assertEquals(reminder('2027-08-25', p, settings, false, false).key, 'final');
  const notice = {
    stage: autoNoticeKey(p, pref),
    status: 'sent',
    sent_at: '2027-06-17T02:00:00Z',
    delivered_at: '2027-06-17T02:03:00Z',
  };
  assert(noticeAllowsCharge(notice, p, pref, p.due_date));
  for (
    const edit of [
      { status: 'failed' },
      { delivered_at: null },
      { delivered_at: '2027-06-30' },
      { sent_at: '2027-06-29' },
      { payload: { bounced: true } },
      { stage: 'issued' },
    ]
  ) assert(!noticeAllowsCharge({ ...notice, ...edit }, p, pref, p.due_date));
  assert(!noticeAllowsCharge(notice, p, pref, '2027-06-30'));
  assert(!noticeAllowsCharge(notice, { ...p, membership_fee_amount: 180 }, pref, p.due_date));
  assert(!noticeAllowsCharge(notice, p, { ...pref, auto_renew: false }, p.due_date));
});
for (
  const stage of [
    'upcoming-30',
    'abandoned',
    'failed',
    'paid',
    'cancelled',
    'processing',
    'notice',
    'transfer',
    'final',
    'stopped',
  ]
) {
  Deno.test('Escaped renewal letter with plain text and no refund bank details · ' + stage, () => {
    const payload = letter({
      name: 'Alex <test>',
      stage,
      product: 'Full',
      period: p.id,
      due: p.due_date,
      end: '2027-08-30',
      fee: 15000,
      exit: { effective: '2027-07-01', refund: 500, bank },
      ref: dueReference(p.id),
      bank: { name: 'Club', bsb: '------', account: '------' },
    });
    assertStringIncludes(payload.html, '&lt;test&gt;');
    assert(
      !payload.html.includes('<test>') && !payload.html.includes(bank.account) &&
        !payload.html.includes('logbook'),
    );
    assertStringIncludes(payload.text, '?renewal=' + p.id);
    if (stage === 'cancelled') assertStringIncludes(payload.text, '10 business days');
    if (stage === 'transfer') assertStringIncludes(payload.text, dueReference(p.id));
  });
}
Deno.test('An account cannot follow another member’s renewal link', async () => {
  const db = {
    from: (t: string) => ({
      select() {
        return this;
      },
      eq() {
        return this;
      },
      maybeSingle() {
        return {
          data: t === 'club_memberships'
            ? { id: 'm', user_id: 'other', product: { name: 'Full' } }
            : { id: p.id, membership_id: 'm' },
        };
      },
    }),
  };
  await assertRejects(() => resolveMember(db, { id: 'member' }, p.id));
});
Deno.test('A locked rollout does no work even if the worker runs', async () => {
  assertEquals(
    await campaign(null, { renewal_automation_enabled: true }, () => {
      throw Error('Delivery');
    }),
    { skipped: true },
  );
});

Deno.test('Only provider-confirmed delivery permits collection and lapse', () => {
  const sent_at = '2027-06-17T02:00:00.000Z', provider_id = '<demo>';
  const row = { sent_at, provider_id };
  const delivered = { messageId: 'demo', event: 'delivered', date: '2027-06-17T02:03:00.000Z' };
  const now = new Date('2027-06-17T02:30:00.000Z');
  assertEquals(receipt(row, [], now).delivered_at, undefined);
  assertEquals(receipt(row, [delivered], now).delivered_at, delivered.date);
  assertEquals(receipt(row, [{ ...delivered, messageId: 'other' }], now).delivered_at, undefined);
  assertEquals(receipt(row, [{ ...delivered, event: 'hardBounce' }, delivered], now).status, 'unknown');
  assertEquals(receipt(row, [], new Date('2027-06-20')).status, 'unknown');
});

Deno.test('Junior checkout needs the right verified guardian. A changed address removes access immediately.', async () => {
  const m = { id: 'j', user_id: 'child', product: { name: 'Junior' } };
  const records: any = {
    club_memberships: m,
    membership_financial_periods: { ...p, membership_id: 'j' },
    renewal_guardians: { guardian_id: 'guardian', verified_email: 'guardian@example.invalid' },
  };
  const user = { email_confirmed_at: '2026-06-01', email: 'guardian@example.invalid' };
  const db = {
    auth: { admin: { getUserById: () => ({ data: { user } }) } },
    from: (t: string) => ({
      select() {
        return this;
      },
      eq() {
        return this;
      },
      maybeSingle() {
        return { data: records[t] };
      },
      order() {
        return {
          data: [{
            ...records[t],
            financial_year_start: '2027-07-01',
            financial_year_end: '2028-06-30',
            fee_disposition: 'paid',
          }],
        };
      },
    }),
  };
  assert(!(await resolveMember(db, { id: 'child' }, p.id)).canAct);
  const guardian = await resolveMember(db, { id: 'guardian' }, p.id);
  assert(guardian.canAct);
  assertEquals(guardian.covered.financial_year_end, '2028-06-30');
  await assertRejects(() => resolveMember(db, { id: 'other' }, p.id));
  user.email = 'changed@example.invalid';
  await assertRejects(() => resolveMember(db, { id: 'guardian' }, p.id));
  await assertRejects(() => resolveMember(db, { id: 'staff' }, p.id, true));
});
Deno.test('Future highlights are hidden for zero hours and work for private registrations', () => {
  const input = {
    name: 'Alex',
    stage: 'upcoming-30',
    period: 'id',
    product: 'Junior',
    fee: 5000,
    due: '2028-07-01',
    end: '2029-06-30',
    guardian: true,
  };
  const output = letter({ ...input, stats: { hours: 0, landings: 0, aircraft: 0 } });
  assert(!output.html.includes('year in the logbook'));
  assertStringIncludes(output.text, 'parent or guardian of Alex');
  const stats = highlights(2028, '2028-07-01', [{
    flight_duration: 1.2,
    private_aircraft_registration: 'VH-ABC',
  }, { flight_duration: 1.3, private_aircraft_registration: 'vh-abc ' }]);
  assertStringIncludes(letter({ ...input, stats }).text, '2.5 hours flown · 1 aircraft');
});

Deno.test('Simulated annual notices go to the verified guardian only, with no invoice or emails sent', async () => {
  const guardian = { guardian_id: 'parent', verified_email: 'parent@example.invalid' };
  const member = { id: 'membership', user_id: 'child', legal_status: 'current', product: { name: 'Junior' } };
  const offer = {
    ...p,
    member,
    financial_year_start: p.due_date,
    financial_year_end: '2028-06-30',
    fee_disposition: 'invoice_required',
  };
  const tables: any = {
    users: [{ id: 'child', name: 'Junior', email: 'member@example.invalid' }, {
      id: 'parent',
      email: guardian.verified_email,
    }],
    renewal_guardians: [guardian],
    renewal_orders: [],
    renewal_exits: [],
    membership_payment_preferences: [],
    renewal_activity: [],
    membership_renewal_deliveries: [],
  };
  const db = {
    auth: {
      admin: {
        getUserById: () => ({
          data: { user: { email: guardian.verified_email, email_confirmed_at: '2025-06-01' } },
        }),
      },
    },
    from: (t: string) => {
      if (!tables[t]) throw Error('Unexpected lookup ' + t);
      let rows = tables[t];
      return {
        select() {
          return this;
        },
        eq(k: string, v: string) {
          rows = rows.filter((r: any) => k !== 'id' || r.id === v);
          return this;
        },
        lt() {
          return this;
        },
        limit() {
          return this;
        },
        order() {
          return this;
        },
        single() {
          return { data: rows[0] };
        },
        maybeSingle() {
          return { data: rows[0] };
        },
        get data() {
          return rows;
        },
      };
    },
  };
  const sent: any[] = [];
  const dryRun = (today: string) =>
    messageFor(
      db,
      offer,
      settings,
      { highlights_from_year: 2028 },
      today,
      (_db: any, _p: any, user: any, key: string, channel: string, payload: any) =>
        sent.push([user.email, key, channel, payload.text]),
    );
  await dryRun('2027-06-01');
  assertEquals(sent[0].slice(0, 3), [guardian.verified_email, 'upcoming-30', 'email']);
  assertStringIncludes(sent[0][3], 'parent or guardian of Junior');
  assert(!sent[0][3].includes('logbook'));
  tables.membership_renewal_deliveries = [{ status: 'sent' }];
  await dryRun('2027-06-01');
  assertEquals(sent.length, 1);
  tables.membership_renewal_deliveries = [];
  await dryRun('2027-08-25');
  assertEquals(sent.slice(1).map((x) => x.slice(1, 3)), [['final', 'email'], ['final', 'sms']]);
  tables.renewal_exits = [{}];
  await dryRun('2027-07-01');
  assertEquals(sent.length, 3);
  tables.renewal_exits = [];
  tables.renewal_guardians = [];
  await assertRejects(() => dryRun('2027-06-01'), Error, 'Guardian needed');
  assertEquals(sent.length, 3);
});

Deno.test('Admin preview reports large cohorts without sending, billing or disclosing bank instructions', async () => {
  const members = Array.from(
    { length: 229 },
    (_, i) => ({
      id: String(i),
      user_id: String(i),
      member: { name: 'Test ' + i, email: 'person@example.invalid', xero_contact_id: 'c' },
      product: { name: i < 15 ? 'Junior' : 'Full', annual_fee: 150 },
      legal_status: 'current',
    }),
  );
  const rows: any = {
    renewal_config: [{}],
    club_memberships: members,
    renewal_guardians: [],
    stripe_connect_settings: [],
    membership_financial_periods: members.map((m, i) => ({
      id: 'p' + i,
      membership_id: m.id,
      fee_disposition: i === 0 ? 'paid' : 'invoice_required',
      membership_fee_amount: 150,
    })),
    renewal_exits: [{
      membership_id: '2',
      id: 'x',
      status: 'requested',
      available: 1000,
      refund: 0,
      donation: 1000,
    }],
    renewal_orders: [],
    membership_renewal_deliveries: [],
  };
  let batches = 0;
  const db = {
    from: (t: string) => {
      assert(t in rows);
      const data = rows[t];
      return {
        data,
        select() {
          return this;
        },
        single() {
          return { data: data[0] };
        },
        maybeSingle() {
          return { data: data[0] };
        },
        order() {
          return this;
        },
        eq() {
          return this;
        },
        or() {
          return this;
        },
        in(k: string, list: string[]) {
          if (k === 'period_id') {
            assert(list.length <= 65);
            batches++;
          }
          return this;
        },
      };
    },
  };
  const result = await administration(db, { action: 'preview', year: 2027 }, 'staff', {
    financial_year_start_month: 7,
    financial_year_start_day: 1,
    renewal_automation_start_date: '2027-06-01',
    non_payment_grace_days: 60,
    renewal_automation_enabled: false,
  });
  assert('list' in result);
  assertEquals(result.list!.length, 229);
  assertEquals(result.list!.filter((r) => r.issues.includes('Guardian needed')).length, 15);
  assertEquals(result.list![0].state, 'paid');
  assertEquals(result.list![2].state, 'cancelled');
  assertEquals(result.delivery, false);
  assertEquals(result.checkout, false);
  assertEquals(batches, 8);
  assertStringIncludes(result.samples!['upcoming-30'].html, 'data-bfc-email-logo');
});
Deno.test('Admin cannot reveal pending details, approve their own refund or close an unapproved refund', async () => {
  const exit = { id: 'exit', actor_id: 'a', member_id: 'm', status: 'requested', sealed_bank: 'fake' };
  const db = {
    from: (t: string) => ({
      select() {
        return this;
      },
      eq() {
        return this;
      },
      single() {
        return { data: t === 'renewal_config' ? {} : exit };
      },
    }),
  };
  const run = (action: string, actor: string) =>
    administration(db, { action, id: exit.id, confirm: true, reference: 'example' }, actor, {});
  await assertRejects(() => run('approve-return', 'a'), Error, 'Another administrator');
  await assertRejects(() => run('approve-return', 'm'), Error, 'Another administrator');
  await assertRejects(() => run('processed', 'staff'), Error, 'Check the status');
  await assertRejects(() => run('reveal-bank', 'staff'), Error, 'Approve the refund');
});
