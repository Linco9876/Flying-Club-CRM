import { assertEquals, assertNotEquals, assertRejects, assertThrows } from 'jsr:@std/assert';
import { FlightHireReviewError, listManualFlightInvoices, manualFlightInvoiceAction } from './manualFlightInvoiceActions.ts';
import { ManualFlightReviewError, priceApprovedFlightSplit, priceManualFlight, verifyManualFlightInvoiceLines, xeroFlightInvoiceDay } from './manualFlightInvoiceQuote.ts';
import { PRIVATE_AIRCRAFT_ID } from './privateAircraftIdentity.ts';

Deno.test('flight invoice filters accept several statuses and preserve single-status requests', async () => {
  const statusesSeen: (string | null)[] = [];
  const db = {
    rpc(name: string, args: { p_status: string | null }) {
      assertEquals(name, 'filter_manual_flight_invoices');
      statusesSeen.push(args.p_status);
      return { data: { ids: [], total: 0 }, error: null };
    },
  };
  await listManualFlightInvoices(db, { filters: { statuses: ['awaiting', 'attention'] } });
  await listManualFlightInvoices(db, { filters: { status: 'paid' } });
  await listManualFlightInvoices(db, { filters: { statuses: [], search: 'Example Pilot' } });
  await assertRejects(() => listManualFlightInvoices(db, { filters: { statuses: ['awaiting', 'unknown'] } }),
    ManualFlightReviewError, 'Choose valid invoice statuses.');
  await assertRejects(() => listManualFlightInvoices(db, { filters: { statuses: 'awaiting' } }),
    ManualFlightReviewError, 'Choose valid invoice statuses.');
  assertEquals(statusesSeen, ['awaiting,attention', 'paid', null]);
});

const id = (end: number) => `00000000-0000-4000-8000-${String(end).padStart(12, '0')}`;
const rate = { charge_type: 'tach', solo_rate: 330, dual_rate: 485 };
const levy = { id: id(8), name: 'Fuel levy', basis: 'hour', amount: 15 };
const flight = {
  id: id(1), start_time: '2026-12-10T23:00:00+11:00', end_time: '2026-12-11T00:00:00+11:00',
  aircraft_id: id(2), student_id: id(3), instructor_id: null, flight_duration: 1, solo_time: 1, start_tach: 100, end_tach: 101,
  dual_time: 0, financial_capture_suppressed: true, aircraft: { registration: 'VH-BIU' },
  student: { name: 'Fixture Pilot', xero_contact_id: id(4), xero_tenant_id: id(9) },
};

function fixture(options: { prepaid?: boolean; split?: boolean; lostResponse?: boolean; hideIssuedInvoice?: boolean; rejectOnce?: 400 | 'local-unavailable' | 'remote-unavailable'; existing?: boolean; expectedHire?: number; fuel?: number; visitor?: boolean; namedVisitor?: boolean; alternatePayer?: boolean; unlinked?: boolean; scholarshipCents?: number;
  privateInstruction?: { name: string; hourly: number; hours: number };
} = {}) {
  const log = structuredClone(flight);
  const instruction = options.privateInstruction;
  if (options.unlinked) Object.assign(log.student, { xero_contact_id: null, xero_tenant_id: null });
  if (options.visitor) Object.assign(log, { student_id: null, student: null, booking: {
    is_guest_booking: true, guest_name: 'Fixture Visitor', guest_email: 'test@example.org',
    casual: { xero_contact_id: options.namedVisitor ? id(4) : null },
  } });
  if (options.split) Object.assign(log, { flight_type_id: id(5), charge_split_status: 'approved',
    charge_split_gross: 345, calculated_cost: 172.5, aircraft_levy_amount: 15, aircraft_levy_snapshot: [levy] });
  const rows: Record<string, any[]> = {
    xero_connection_settings: [{ id: true, tenant_id: id(9), expected_tenant_id: id(9), disconnected_at: null }],
    xero_balance_snapshots: [],
    account_transactions: [],
    flight_logs: [log], manual_flight_invoice_reviews: [], manual_flight_invoice_events: [], xero_operation_log: [],
    flight_charge_shares: [], shared_flight_invoice_statuses: [], ground_session_logs: [], membership_financial_periods: [], xero_invoice_portal_payments: [],
    manual_flight_invoice_adjustments: [], aircraft_rates: [{ ...rate, flight_type_id: id(5),
      flight_types: { name: options.prepaid ? 'Pre-Paid' : 'PAYG', active: true } }],
    aircraft_levies: [{ ...levy, amount: options.fuel ?? levy.amount, aircraft_id: id(2), enabled: true, flight_type_ids: [id(5)],
      starts_on: '2026-12-07', ends_on: '9999-12-31' }],
    flight_types: [{ id: id(5), name: options.prepaid ? 'Pre-Paid' : 'PAYG' }],
    payment_methods: [{ id: id(51), system_key: 'pilot_account', active: true }],
    flight_charge_split_approvals: [{ flight_log_id: id(1), gross: 345, flight_hours: 1, member_amount: 172.5,
      proposal: { basis: 'amount' }, allocations: [
        { destination:'payment', paymentMethodId: id(51), amount: 50 },
        { destination:'payment', paymentMethodId: id(52), amount: 122.5 },
        { destination:'maintenance', amount: 172.5 },
      ] }],
  };
  const settings: Record<string, unknown> = {};
  if (instruction) {
    Object.assign(log, { aircraft_id: PRIVATE_AIRCRAFT_ID, aircraft: { registration: 'Private aircraft' },
      instructor_id: id(10), private_aircraft_registration: 'VH-TST',
      start_time: '2026-12-03T09:00:00+11:00', end_time: '2026-12-03T10:06:00+11:00',
      start_tach: 0, end_tach: instruction.hours, flight_duration: instruction.hours, dual_time: instruction.hours, solo_time: 0 });
    Object.assign(rows.aircraft_rates[0], { charge_type: 'tach', solo_rate: 0, dual_rate: instruction.hourly,
      flight_types: { name: instruction.name, active: true } });
    Object.assign(rows.flight_types[0], { name: instruction.name, xero_item_code: 'AIRCRAFT TRAINING OWN PLANE' });
  }
  let accountingIssue = '';
  const collectionLocks = new Set<string>();
  let collectionBusy = false;
  let pendingCollection = false;
  const ctx = { settings, connection: { tenant_id: id(9), expected_tenant_id: id(9), connection_mode: 'posting',
    posting_enabled: true, scope: 'accounting.invoices accounting.payments' } };
  const calls: string[] = [];
  let availableCredit = 500;
  let availableCreditNotes = 0;
  let interruptPrepaid = false;
  let stripeConfigured = true;
  const contact = { ContactID: id(14), ContactStatus: 'ACTIVE', Name: 'BFC Visitor Flights', EmailAddress: '' };
  const otherInvoices: any[] = [];
  let interruptVoid = false;
  let interruptReplacement = false;
  let alternateActive = true;
  let rejectionPending = options.rejectOnce;
  const creditNotes: Record<string, unknown> = {};
  let xeroInvoice: any = options.existing ? {
    InvoiceID: id(40), InvoiceNumber: 'Existing', Date: '2026-12-10', Total: 345, AmountDue: 345, Status: 'AUTHORISED',
    Contact: { ContactID: id(4) }, Type: 'ACCREC', CurrencyCode: 'AUD',
  } : null;
  const db = {
    from(table: string) {
      const filters: ((row: any) => boolean)[] = [];
      let operation: 'read'|'update'|'insert' = 'read';
      let value: any;
      let single = false;
      const result = () => {
        const matching = rows[table].filter(row => filters.every(filter => filter(row)));
        if (operation === 'update') matching.forEach(row => Object.assign(row, value));
        if (operation === 'insert') rows[table].push(value);
        const output = operation === 'insert' ? [value] : matching;
        return { data: structuredClone(single ? output[0] ?? null : output), error: null, count: output.length };
      };
      const chain: any = {
        select: () => chain, order: () => chain, range: () => chain,
        gte: (field: string, v: string) => { if (table === 'aircraft_levies') filters.push(r => r[field] >= v); return chain; },
        lte: (field: string, v: string) => { if (table === 'aircraft_levies') filters.push(r => r[field] <= v); return chain; },
        or: () => chain, limit: () => chain, not: () => chain,
        eq: (field: string, v: unknown) => {
          if (field === 'details->>creditRequestId') filters.push(r => r.details?.creditRequestId === v);
          else if (!(table === 'aircraft_rates' && field === 'aircraft_id') && field !== 'active') filters.push(r => r[field] === v);
          return chain;
        },
        neq: (field: string, v: unknown) => { filters.push(r => r[field] !== v); return chain; },
        in: (field: string, v: unknown[]) => { filters.push(r => v.includes(r[field])); return chain; },
        maybeSingle: () => { single = true; return chain; },
        update: (v: any) => { operation = 'update'; value = v; return chain; },
        insert: (v: any) => { operation = 'insert'; value = v; return chain; },
        then: (resolve: (result: any) => void) => Promise.resolve(result()).then(resolve),
      };
      return chain;
    },
    rpc(_name: string, params: any) {
      let [review] = rows.manual_flight_invoice_reviews;
      if (_name === 'share_existing_flight_charge') {
        assertEquals(params.p_actor, id(6));
        assertEquals(params.p_flight_id, log.id);
        rows.flight_charge_shares.push(
          { flight_log_id: log.id, payer_id: log.student_id, amount_cents: params.p_quote.totalCents - params.p_second_cents },
          { flight_log_id: log.id, payer_id: params.p_second_payer, amount_cents: params.p_second_cents },
        );
        Object.assign(log, { has_shared_charge: true });
        return { data: null, error: null };
      }
      if (_name === 'project_manual_flight_invoice') {
        Object.assign(review, { status: params.p_status, quote: params.p_quote, xero_invoice_id: params.p_invoice_id,
          xero_invoice_status: params.p_invoice_status, xero_invoice_number: params.p_number,
          xero_amount_due_cents: params.p_due_cents, last_error: null });
        Object.assign(log, { xero_invoice_id: params.p_invoice_id, payment_status: params.p_due_cents === 0 &&
          params.p_status === 'invoiced' ? 'paid' : 'pending' });
        return { data: structuredClone(review), error: null };
      }
      if (params.p_action === 'exclude') {
        if (!review) {
          review = { flight_log_id: params.p_flight_id };
          rows.manual_flight_invoice_reviews.push(review);
          Object.assign(log, { review });
        }
        Object.assign(review, { status: 'excluded', review_reason: params.p_reason });
        rows.manual_flight_invoice_events.push({ flight_log_id: params.p_flight_id, action: 'no_invoice',
          actor_id: params.p_actor, details: { reason: params.p_reason } });
        return { data: structuredClone(review), error: null };
      }
      if (params.p_action === 'approve') {
        if (review && review.status !== 'excluded') return { error: new Error('Already approved') };
        if (review) rows.manual_flight_invoice_reviews.length = 0;
        review = { flight_log_id: params.p_flight_id, operation_token: params.p_token, status: 'issuing', quote: params.p_quote };
        rows.manual_flight_invoice_reviews.push(review);
        Object.assign(log, { review });
      } else Object.assign(review, { operation_token: params.p_token });
      return { data: structuredClone(review), error: null };
    },
  };
  const deps = {
    day: (date?: Date) => date ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Melbourne', dateStyle: 'short' }).format(date) : '2026-12-17',
    request: async (args: any): Promise<any> => {
      calls.push(`${args.method || 'GET'} ${args.path}`);
      if (args.path.startsWith('CreditNotes/')) return { CreditNotes: [creditNotes[args.path.split('/').at(-1)]] };
      if (args.path.startsWith('CreditNotes?')) {
        const number = decodeURIComponent(args.path).match(/CreditNoteNumber=="([^"]+)"/)?.[1];
        return { CreditNotes: Object.values(creditNotes).filter((note: any) => note.CreditNoteNumber === number) };
      }
      if (args.path.startsWith('Contacts?')) return { Contacts: [contact] };
      if (args.path.startsWith('Contacts/')) return { Contacts: [args.path.endsWith(id(77)) ?
        { ContactID: id(77), ContactStatus: alternateActive ? 'ACTIVE' : 'ARCHIVED', Name: 'TIF' } :
        args.path.endsWith(id(14)) ? contact : { ContactID: id(4), ContactStatus: 'ACTIVE', Name: 'Fixture Pilot' }] };
      if (args.method === 'POST' && args.path === `Invoices/${id(7)}`) {
        assertEquals(args.body.Invoices, [{ InvoiceID: id(7), Status: 'VOIDED' }]);
        assertEquals(args.idempotencyKey, `flight-void-${id(7)}`);
        Object.assign(xeroInvoice, { Status: 'VOIDED', AmountDue: 0 });
        if (interruptVoid) throw new Error('Response lost after void');
        return { Invoices: [xeroInvoice] };
      }
      if (args.method === 'POST' && args.idempotencyKey === `manual-flight-replacement-${id(7)}`) {
        const payload = args.body.Invoices[0];
        assertEquals(payload.Contact.ContactID, id(77));
        assertEquals(payload.InvoiceNumber, undefined);
        assertEquals(payload.LineAmountTypes, 'Inclusive');
        assertEquals(payload.Reference, `Fixture ${options.visitor ? 'Visitor' : 'Pilot'} · 2026-12-10 · VH-BIU · replaces INV-11650`);
        assertEquals(new URL(payload.Url).searchParams.get('replaces'), id(7));
        if (payload.LineItems[0].Description === '60 min Gift voucher') {
          assertEquals(payload.LineItems.map((item: any) => [item.Description, item.AccountCode, item.TaxType, item.ItemCode, item.Quantity, item.UnitAmount]),
            [['60 min Gift voucher', '280.1', 'OUTPUT', 'AIRCRAFT TRAINING TIF 60', 1, 250]]);
        } else {
          assertEquals(payload.LineItems, xeroInvoice.LineItems);
        }
        const total = payload.LineItems.reduce((sum: number, line: any) => sum + line.Quantity * line.UnitAmount, 0);
        const issued = { ...payload, InvoiceID: id(78), InvoiceNumber: 'INV-11651', Total: total, AmountDue: total, AmountPaid: 0, AmountCredited: 0 };
        otherInvoices.push(issued);
        if (interruptReplacement) throw new Error('Response lost after replacement');
        return { Invoices: [issued] };
      }
      if (args.method === 'POST') {
        const payload = args.body.Invoices[0];
        if (rejectionPending) {
          const rejection = rejectionPending;
          rejectionPending = undefined;
          if (rejection === 'local-unavailable') {
            throw Object.assign(new Error('Xero request scheduling is unavailable.'), { status: 503, xeroRequestNotSent: true });
          }
          if (rejection === 'remote-unavailable') {
            throw Object.assign(new Error('Xero service is unavailable.'), { status: 503 });
          }
          throw Object.assign(new Error('Xero rejected the request'), { status: 400 });
        }
        assertEquals(payload.InvoiceNumber, undefined);
        const sharedVisitor = options.visitor && !options.namedVisitor;
        assertEquals(payload.Reference, options.visitor && (sharedVisitor || options.alternatePayer)
          ? `Visitor · Fixture Visitor · ${instruction ? 'VH-TST' : 'VH-BIU'}` : options.alternatePayer ? 'Flight · Fixture Pilot · VH-BIU' : 'Flight');
        assertEquals(payload.Contact.ContactID, options.alternatePayer ? id(77) : sharedVisitor ? id(14) : id(4));
        assertEquals(new URL(payload.Url).searchParams.get('flight'), id(1));
        const flightLines = options.scholarshipCents ? payload.LineItems.slice(0, -1) : payload.LineItems;
        if (options.scholarshipCents) assertEquals(payload.LineItems.at(-1), { AccountCode: '815', TaxType: 'BASEXCLUDED',
          Description: 'BFC Scholarship Contribution', Quantity: 1, UnitAmount: options.scholarshipCents / 100, ItemCode: 'BFC-SCHOLARSHIP' });
        if (instruction) {
          assertEquals(flightLines, [{ AccountCode: '280', TaxType: 'OUTPUT', Tracking: [],
            Description: instruction.name, Quantity: instruction.hours, UnitAmount: instruction.hourly,
            ItemCode: 'AIRCRAFT TRAINING OWN PLANE' }]);
        } else assertEquals(flightLines.map((line: any) => [line.Description, line.UnitAmount]), [
          [options.prepaid ? 'Aircraft Hire Prepaid' : 'Aircraft Hire PAYG', options.expectedHire ?? (options.split ? 165 : 330)],
          ['Fuel levy - VH-BIU', options.split ? 7.5 : options.fuel ?? 15],
        ]);
        assertEquals(payload.LineAmountTypes, 'Inclusive');
        const flightTotal = instruction ? Math.round(instruction.hours * instruction.hourly * 100) / 100
          : options.expectedHire === undefined ? (options.split ? 172.5 : 345) : options.expectedHire + (options.fuel ?? 15);
        const total = flightTotal + (options.scholarshipCents ?? 0) / 100;
        xeroInvoice = { ...payload, InvoiceID: id(7), InvoiceNumber: 'INV-11650', Total: total, AmountDue: total, AmountPaid: 0 };
        if (options.lostResponse) throw new Error('Xero timed out');
        return { Invoices: [xeroInvoice] };
      }
      if (options.hideIssuedInvoice) return { Invoices: [] };
      const where = decodeURIComponent(args.path);
      const byNumber = where.match(/InvoiceNumber=="([^"]+)"/)?.[1];
      return { Invoices: [xeroInvoice, ...otherInvoices].filter(invoice => invoice && (!byNumber || invoice.InvoiceNumber === byNumber)) };
    },
    invoice: async (invoiceId?: string) => structuredClone(otherInvoices.find(invoice => invoice.InvoiceID === invoiceId) ?? xeroInvoice),
    checkAccounting: async (type: any) => {
      if (accountingIssue) throw new ManualFlightReviewError(accountingIssue);
      return { accountCode: type?.id === id(79) ? '280.1' : '280', taxType: 'OUTPUT' };
    },
    confirmAccounting: async (_flight: any, type: any) =>
      ({ accountCode: type?.id === id(79) ? '280.1' : '280', taxType: 'OUTPUT', tracking: [] }),
    scholarshipAccounting: async () => ({ accountCode: '815', taxType: 'BASEXCLUDED', itemCode: 'BFC-SCHOLARSHIP' }),
    ensureScholarshipItem: async (line: { ItemCode: string }) => {
      calls.push(`ensure item ${line.ItemCode}`);
    },
    assertNoHold: async () => {
      if (pendingCollection) throw new ManualFlightReviewError('A payment is already in progress.');
    },
    lockInvoiceCollection: async (id: string) => {
      if (collectionBusy || collectionLocks.has(id)) throw new ManualFlightReviewError('This invoice is already being paid or updated.');
      calls.push('lock collection');
      collectionLocks.add(id);
      return async () => { collectionLocks.delete(id); calls.push('release collection'); };
    },
    creditItems: async (contactId: string) => {
      calls.push(`read credit ${contactId}`);
      return [
        { amount: availableCredit, kind: 'overpayment' as const },
        { amount: availableCreditNotes, kind: 'credit_note' as const },
      ];
    },
    prepareDelivery: async (mode: string) => {
      if (mode === 'stripe_link' && !stripeConfigured) throw new Error('Stripe is not configured');
      return { send: async () => { calls.push('deliver ' + mode); } };
    },
    allocateCredit: async (_invoiceId: string, contactId: string, amount: number, noteAmount: number, beforeAllocation: () => Promise<void>,
      onAllocation: (source: Record<string, unknown>) => Promise<void>) => {
      calls.push(`read credit ${contactId}`);
      if (availableCredit < amount - noteAmount || availableCreditNotes < noteAmount) {
        throw new ManualFlightReviewError('Available Xero credit changed.');
      }
      await beforeAllocation();
      const allocations = [
        ...(noteAmount ? [{ kind: 'credit_note', amount: noteAmount }] : []),
        ...(amount > noteAmount ? [{ kind: 'overpayment', amount: amount - noteAmount }] : []),
      ];
      for (const source of allocations) {
        if (source.kind === 'credit_note') {
          calls.push('allocate credit note');
          availableCreditNotes -= source.amount;
        } else {
          if (interruptPrepaid) throw new Error('The prepaid allocation failed after the credit note was applied.');
          calls.push('allocate prepaid');
          availableCredit -= source.amount;
        }
        xeroInvoice.AmountDue -= source.amount;
        await onAllocation({ ...source, allocationId: id(source.kind === 'credit_note' ? 91 : 92) });
      }
      return { applied: amount, allocations, availableCreditAfter: availableCredit + availableCreditNotes,
        creditNoteCreditAfter: availableCreditNotes };
    },
  };
  const run = (action: string, body: any = {}) =>
    manualFlightInvoiceAction(db, ctx, action, { flightId: id(1), rateId: id(5), ...body }, id(6), deps);
  const preview = () => run('preview-manual-flight-invoice');
  const approve = async (fingerprint: string, extra: Record<string, unknown> = {}) =>
    run('approve-manual-flight-invoice', { confirm: true, checkedExisting: true, fingerprint, ...extra });
  return { run, preview, approve, calls, rows, creditNotes, settings, contact, otherInvoices, deps,
    setCreditNotes: (amount: number) => { availableCreditNotes = amount; },
    interruptPrepaid: () => { interruptPrepaid = true; },
    setAccountingIssue: (issue: string) => { accountingIssue = issue; }, status: () => rows.manual_flight_invoice_reviews[0]?.status,
    disconnectStripe: () => { stripeConfigured = false; },
    interruptVoid: () => { interruptVoid = true; },
    interruptReplacement: () => { interruptReplacement = true; },
    archiveAlternate: () => { alternateActive = false; },
    setInvoiceCredits: (amount: number) => { xeroInvoice.AmountCredited = amount; },
    setCollectionBusy: (value: boolean) => { collectionBusy = value; },
    setPendingCollection: (value: boolean) => { pendingCollection = value; },
    useLegacyNumber: () => {
      const payload = rows.manual_flight_invoice_reviews[0].quote.payload;
      delete payload.Url;
      payload.InvoiceNumber = `BFC-FL-${id(1)}`;
      xeroInvoice.InvoiceNumber = payload.InvoiceNumber;
    },
    setCredit: (amount: number) => { availableCredit = amount; },
    setInvoiceContact: (contactId: string) => { xeroInvoice.Contact.ContactID = contactId; },
    list: (body: Record<string, unknown> = {}, actor = id(6)) => listManualFlightInvoices(db, body, actor),
    setInvoiceDue: (amount: number) => {
      xeroInvoice.AmountDue = amount;
      xeroInvoice.Status = amount === 0 ? 'PAID' : 'AUTHORISED';
    } };
}

Deno.test('invoice rows show Pilot accounts prepaid credit, keeping notes, outstanding invoices and unknowns separate', async () => {
  const f = fixture();
  const checked = '2026-12-23T20:00:00Z';
  const snapshot = { contact_id: id(4), tenant_id: id(9), overpayment_cents: 5500, prepayment_cents: 1825,
    credit_note_cents: 50000, outstanding_cents: 34400, checked_at: checked };
  f.rows.xero_balance_snapshots.push(snapshot, { ...snapshot, tenant_id: id(88), overpayment_cents: 99999 });
  f.rows.flight_logs.push({ ...flight, id: id(22) });
  const list = async () => (await f.list()).flights.map(row => row.prepaidCredit);
  const expected = { contactId: id(4), prepaidCents: 7325, checkedAt: checked };
  assertEquals(await list(), [expected, expected]);
  Object.assign(snapshot, { overpayment_cents: 0, prepayment_cents: 0 });
  assertEquals((await list())[0]?.prepaidCents, 0);
  f.rows.xero_connection_settings[0].disconnected_at = checked;
  assertEquals(await list(), [null, null]);
  f.rows.xero_connection_settings[0].disconnected_at = null;
  f.rows.xero_connection_settings[0].expected_tenant_id = id(80);
  assertEquals(await list(), [null, null]);
  f.rows.xero_connection_settings[0].expected_tenant_id = id(9);
  f.rows.xero_balance_snapshots.length = 0;
  assertEquals(await list(), [null, null]);
  assertEquals(f.calls, []);
});

Deno.test('invoice credit follows the approved payer while hiding shared, changed and unrelated accounts', async () => {
  const f = fixture();
  const snapshot = { tenant_id: id(9), overpayment_cents: 5000, prepayment_cents: 0, checked_at: '2026-12-23T20:00:00Z' };
  f.rows.xero_balance_snapshots.push({ ...snapshot, contact_id: id(4) }, { ...snapshot, contact_id: id(8), prepayment_cents: 3000 });
  const log = f.rows.flight_logs[0];
  const credit = async () => (await f.list()).flights[0].prepaidCredit;
  log.has_shared_charge = true;
  assertEquals(await credit(), null);
  log.has_shared_charge = false;
  log.student.xero_tenant_id = id(20);
  assertEquals(await credit(), null);
  log.student.xero_tenant_id = id(9);
  log.review = { status: 'invoiced', xero_invoice_id: id(40), quote: { contactId: id(8), tenantId: id(9), mode: 'payg' } };
  assertEquals(await credit(), null);
  log.review.quote.alternatePayer = true;
  assertEquals((await credit())?.prepaidCents, 8000);
  log.review.quote.tenantId = id(20);
  assertEquals(await credit(), null);
  log.review.quote.tenantId = id(9);
  log.review.quote.visitorReference = 'Shared visitor';
  assertEquals(await credit(), null);
  assertEquals(f.calls, []);
});

Deno.test('the finance queue displays the saved multiline flight observations', async () => {
  const f = fixture();
  const observations = 'Crosswind circuits.\nInstructor confirmed no member charge.';
  Object.assign(f.rows.flight_logs[0], { observations });
  assertEquals((await f.list()).flights[0].observations, observations);
  assertEquals(f.calls, []);
});

Deno.test('an administrator can save a reviewed split on one existing flight without posting to Xero', async () => {
  const f = fixture({ prepaid: true });
  Object.assign(f.rows.flight_logs[0], { start_time: '2026-12-05T08:00:00+11:00' });
  f.rows.aircraft_levies[0].starts_on = '2026-12-01';
  f.setCredit(0);
  const preview = await f.preview() as any;
  assertEquals(preview.sharePilotId, id(3));
  const inputs = { fingerprint: preview.fingerprint, secondPayerId: id(82), secondCents: 14000, confirm: true, checkedExisting: true };
  await assertRejects(() => f.run('share-manual-flight-charge', { ...inputs, fingerprint: 'stale' }), ManualFlightReviewError, 'Preview');
  f.rows.account_transactions.push({ flight_log_id: id(1), verified_status: 'verified' });
  await assertRejects(() => f.run('share-manual-flight-charge', inputs), ManualFlightReviewError, 'existing receipt');
  f.rows.account_transactions.length = 0;
  f.otherInvoices.push({ InvoiceID: id(83), InvoiceNumber: 'Existing', Status: 'PAID', Total: 345 });
  await assertRejects(() => f.run('share-manual-flight-charge', inputs), ManualFlightReviewError, 'matching invoice');
  f.otherInvoices.length = 0;
  assertEquals(f.rows.flight_charge_shares, []);
  assertEquals(await f.run('share-manual-flight-charge', inputs), { sharedCharge: true });
  assertEquals(f.rows.flight_charge_shares, [
    { flight_log_id: id(1), payer_id: id(3), amount_cents: 20500 },
    { flight_log_id: id(1), payer_id: id(82), amount_cents: 14000 },
  ]);
  assertEquals((await f.list()).flights[0].sharedCharge, true);
  f.rows.shared_flight_invoice_statuses.push({ flight_log_id: id(1), status: 'paid' });
  const callsBeforeListing = f.calls.length;
  assertEquals((await f.list()).flights[0].sharedInvoiceStatus, 'paid');
  assertEquals(f.calls.length, callsBeforeListing);
  assertEquals(f.rows.flight_logs.length, 1);
  assertEquals(f.calls.some(call => call.startsWith('POST') || call.startsWith('read credit')), false);
  await assertRejects(() => f.run('share-manual-flight-charge', inputs), ManualFlightReviewError, 'outside the standard approval queue');
});

Deno.test('records and updates each no-invoice category without changing the flight or calling Xero', async () => {
  const f = fixture();
  Object.assign(f.rows.flight_logs[0], { payment_status: 'free' });
  assertEquals((await f.list()).flights[0].canRecordNoInvoice, true);
  const note = 'Approved by club operations.';
  for (const category of ['Maintenance', 'BFC Ops', 'Complimentary']) {
    const result = await f.run('exclude-manual-flight-invoice', { category, reason: note, confirm: true }) as any;
    assertEquals(result.review.status, 'excluded');
    assertEquals(result.review.noInvoiceCategory, category);
    assertEquals(result.review.reason, note);
    assertEquals((await f.list()).flights[0].review?.noInvoiceCategory, category);
    assertEquals(f.rows.manual_flight_invoice_events.at(-1).details.reason, category + '\n' + note);
  }
  assertEquals(f.rows.flight_logs[0].payment_status, 'free');
  assertEquals(f.rows.flight_logs[0].flight_duration, flight.flight_duration);
  assertEquals(f.calls, []);
});

Deno.test('manual no-invoice reasons and a later explicit invoice review remain available', async () => {
  const f = fixture();
  await assertRejects(() => f.run('exclude-manual-flight-invoice', { category: 'Not a category', confirm: true }),
    ManualFlightReviewError, 'valid no-invoice category');
  await assertRejects(() => f.run('exclude-manual-flight-invoice', { category: 'Maintenance' }),
    ManualFlightReviewError, 'Confirm that this flight');
  const result = await f.run('exclude-manual-flight-invoice', { reason: 'Club receipt was checked', confirm: true }) as any;
  assertEquals(result.review.reason, 'Club receipt was checked');
  assertEquals(result.review.noInvoiceCategory, undefined);
  const preview = await f.preview() as any;
  await f.approve(preview.fingerprint);
  assertEquals((await f.list()).flights[0].canRecordNoInvoice, false);
  assertEquals(f.status(), 'invoiced');
  await assertRejects(() => f.run('exclude-manual-flight-invoice', { category: 'Complimentary', confirm: true }),
    ManualFlightReviewError, 'existing invoice');
});

Deno.test('a changed flight can be marked no invoice again after a previous no-invoice review', async () => {
  const f = fixture();
  await f.run('exclude-manual-flight-invoice', { category: 'Maintenance', reason: 'Engine test', confirm: true });
  f.rows.flight_logs[0].flight_duration = 1.2;
  f.rows.manual_flight_invoice_reviews[0].status = 'correction_required';
  const changed = (await f.list()).flights[0];
  assertEquals(changed.canRecordNoInvoice, true);
  assertEquals(changed.review?.noInvoiceCategory, 'Maintenance');
  assertEquals(changed.review?.reason, 'Engine test');
  await f.run('exclude-manual-flight-invoice', { category: 'BFC Ops', confirm: true });
  assertEquals((await f.list()).flights[0].review?.noInvoiceCategory, 'BFC Ops');
  assertEquals(f.status(), 'excluded');
  assertEquals(f.calls, []);
});

Deno.test('no-invoice classification respects splits and recorded or pending payments', async () => {
  const f = fixture({ split: true });
  const mark = () => f.run('exclude-manual-flight-invoice', { category: 'Complimentary', confirm: true });
  assertEquals((await f.list()).flights[0].canRecordNoInvoice, false);
  await assertRejects(mark, ManualFlightReviewError, 'voucher or split');
  f.rows.flight_logs[0].charge_split_status = null;
  f.rows.account_transactions.push({ id: id(9), flight_log_id: id(1) });
  await assertRejects(mark, ManualFlightReviewError, 'payment recorded against this flight');
  f.rows.account_transactions.length = 0;
  f.setPendingCollection(true);
  await assertRejects(mark, ManualFlightReviewError, 'payment is already in progress');
  assertEquals(f.status(), undefined);
  assertEquals(f.calls, []);
});

Deno.test('queue and preview remain local/read-only; one explicit approval posts the two invoice lines', async () => {
  const f = fixture();
  assertEquals((await f.list()).total, 1);
  const quote = await f.preview() as any;
  assertEquals(f.calls.some(call => call.startsWith('POST')), false);
  assertEquals(quote.quote.totalCents, 34500);
  await assertRejects(() => f.approve('stale'), Error, 'details changed');
  assertEquals(f.status(), undefined);
  await f.approve(quote.fingerprint);
  assertEquals(f.status(), 'invoiced');
  assertEquals(f.calls.filter(call => call.startsWith('POST')).length, 1);
  const previewCredit = await f.run('preview-manual-flight-credit') as any;
  assertEquals(previewCredit.maxCents, 34500);
  assertEquals(f.calls.includes('allocate prepaid'), false);
  f.setInvoiceDue(0);
  const updated = await f.run('refresh-manual-flight-invoice') as any;
  assertEquals(updated.review.amountDueCents, 0);
  assertEquals(f.rows.flight_logs[0].payment_status, 'paid');
});

Deno.test('lists a logged prepaid suggestion without quoting or posting it', async () => {
  const f = fixture({ prepaid: true });
  f.rows.flight_logs[0].invoice_rate_type_id = id(5);
  assertEquals((await f.list()).flights[0].suggestedRate, { id: id(5), name: 'Pre-Paid' });
  assertEquals(f.rows.flight_logs[0].flight_type_id, undefined);
  assertEquals(f.status(), undefined);
  assertEquals(f.calls, []);
});

Deno.test('a suggested rate never substitutes for verified historic hire', async () => {
  const f = fixture({ prepaid: true });
  Object.assign(f.rows.flight_logs[0], {
    start_time: '2026-12-04T10:00:00+11:00', invoice_rate_type_id: id(5),
  });
  await assertRejects(f.preview, Error, 'Enter the actual hire amount');
  assertEquals(f.status(), undefined);
});

Deno.test('the configured fuel schedule enables the covered rate from the first local day', async () => {
  const f = fixture({ prepaid: true });
  Object.assign(f.rows.flight_logs[0], {
    start_time: '2026-11-30T13:00:00Z', invoice_rate_type_id: id(5), flight_duration: 0.9,
    solo_time: 0, dual_time: 0.9, start_tach: 100, end_tach: 100.9, instructor_id: id(10),
  });
  f.rows.aircraft_rates[0].dual_rate = 470;
  f.rows.aircraft_rates.push({ ...rate, flight_type_id: id(20), flight_types: { name: 'PAYG', active: true } });
  f.rows.flight_types.push({ id: id(20), name: 'PAYG' });
  f.rows.aircraft_levies[0].starts_on = '2026-12-01';
  const initial = await f.run('preview-manual-flight-invoice', { rateId: undefined }) as any;
  assertEquals(initial.flightDate, '2026-12-01');
  assertEquals(initial.options.map((option: any) => [option.id, option.requiresReviewedHire]), [[id(5), false], [id(20), true]]);
  await assertRejects(() => f.run('preview-manual-flight-invoice', { rateId: id(20) }), FlightHireReviewError, 'no saved price');
  const preview = await f.preview() as any;
  assertEquals(preview.requiresReviewedHire, false);
  assertEquals(preview.quote.hireCents, 42300);
  assertEquals(preview.quote.levyCents, 1350);
  assertEquals(preview.quote.totalCents, 43650);
  assertEquals(preview.quote.lines.levies, [{ name: 'Fuel levy', quantity: 0.9, unitAmount: 15 }]);
  assertEquals(f.status(), undefined);
  assertEquals(f.calls.some(call => call.startsWith('POST')), false);
});

Deno.test('Xero timeout is recovered by the source URL without a second POST', async () => {
  const f = fixture({ lostResponse: true });
  const quote = await f.preview() as any;
  await assertRejects(() => f.approve(quote.fingerprint), Error, 'Xero timed out');
  assertEquals(f.status(), 'issuing');
  await f.run('retry-manual-flight-invoice', { confirm: true });
  assertEquals(f.status(), 'invoiced');
  assertEquals(f.calls.filter(call => call.startsWith('POST')).length, 1);
});

Deno.test('same-date Xero candidate must be deliberately linked and sends no POST', async () => {
  const f = fixture({ existing: true });
  const quote = await f.preview() as any;
  await assertRejects(() => f.approve(quote.fingerprint), Error, 'already matches');
  const result = await f.approve(quote.fingerprint, { existingInvoiceId: id(40) }) as any;
  assertEquals(result.review.invoiceNumber, 'Existing');
  assertEquals(f.calls.some(call => call.startsWith('POST')), false);
});

Deno.test('prepaid credit is a separate write on a verified invoice', async () => {
  const f = fixture({ prepaid: true });
  const quote = await f.preview() as any;
  await f.approve(quote.fingerprint);
  assertEquals(f.calls.includes('allocate prepaid'), false);
  const credit = await f.run('preview-manual-flight-credit') as any;
  assertEquals(credit.maxCents, 34500);
  await assertRejects(() => f.run('apply-manual-flight-credit', {
    confirm: true, expectedDueCents: 34400, amountCents: 34500,
  }), Error, 'balance changed');
  f.setCredit(300);
  assertEquals((await f.run('preview-manual-flight-credit') as any).maxCents, 0);
  await assertRejects(() => f.run('apply-manual-flight-credit', { confirm: true, expectedDueCents: 34500, amountCents: 30000 }),
    Error, 'full approved prepaid amount');
  f.setCredit(345);
  const result = await f.run('apply-manual-flight-credit', { confirm: true, expectedDueCents: 34500, amountCents: 34500 }) as any;
  assertEquals(result.review.amountDueCents, 0);
  assertEquals(f.calls.filter(call => call === 'allocate prepaid').length, 1);
});

Deno.test('an approved flight can apply its reviewed prepaid amount without a separate preview', async () => {
  const f = fixture({ prepaid: true });
  const approved = await f.approve((await f.preview() as any).fingerprint) as any;
  assertEquals(approved.review.prepaidAllocationCents, 34500);
  assertEquals(approved.prepaidBalance.contactId, id(4));
  const apply = () => f.run('apply-manual-flight-credit', {
    confirm: true, expectedDueCents: approved.review.amountDueCents, amountCents: approved.review.prepaidAllocationCents,
  });
  f.setCollectionBusy(true);
  await assertRejects(apply, ManualFlightReviewError, 'already being paid or updated');
  f.setCollectionBusy(false);
  f.setCredit(344);
  f.calls.length = 0;
  await assertRejects(apply, ManualFlightReviewError, 'Available Xero credit changed');
  assertEquals(f.calls.filter(call => call.startsWith('read credit')).length, 1);
  assertEquals(f.calls.includes('allocate prepaid'), false);
  assertEquals(f.rows.manual_flight_invoice_reviews[0].credit_review_required === true, false);

  f.setCredit(400);
  f.calls.length = 0;
  const payment = await apply() as any;
  assertEquals(f.calls.filter(call => call.startsWith('read credit')).length, 1);
  assertEquals(f.calls.filter(call => call === 'allocate prepaid').length, 1);
  assertEquals(f.calls.includes('lock collection'), true);
  assertEquals(f.calls.includes('release collection'), true);
  assertEquals(payment.review.amountDueCents, 0);
  assertEquals(payment.review.prepaidAllocationCents, null);
  assertEquals(payment.prepaidBalance.availableCents, 5500);
});

Deno.test('lost credit responses can only be confirmed for the same verified request, admin and current invoice without calling Xero', async () => {
  const f = fixture();
  f.setCredit(125);
  await f.approve((await f.preview() as any).fingerprint);
  const target = { flightId: id(1), creditRequestId: id(88) };
  const paid = await f.run('apply-manual-flight-credit', {
    ...target, confirm: true, amountCents: 7300, expectedDueCents: 34500,
  }) as any;
  const before = [...f.calls];
  const [review] = f.rows.manual_flight_invoice_reviews;
  f.rows.flight_logs[0].review = review;
  const receipt = (await f.list(target)).creditReceipt;
  assertEquals(receipt?.requestId, target.creditRequestId);
  assertEquals(receipt?.appliedCents, 7300);
  assertEquals(receipt?.invoiceId, paid.review.invoiceId);
  assertEquals(receipt?.prepaidBalance?.availableCents, 5200);
  assertEquals((await f.list()).creditReceipt, undefined);
  assertEquals((await f.list(target, id(7))).creditReceipt, null);
  assertEquals((await f.list({ ...target, creditRequestId: id(89) })).creditReceipt, null);
  for (const invalid of [{ credit_review_required: true }, { xero_amount_due_cents: 0 },
      { xero_invoice_id: id(90) }, { quote: { ...review.quote, contactId: id(91) } },
      { quote: { ...review.quote, tenantId: id(92) } }, { last_error: 'Reconcile this payment' }]) {
    f.rows.flight_logs[0].review = { ...review, ...invalid };
    assertEquals((await f.list(target)).creditReceipt, null);
  }
  assertEquals(f.calls, before);
  assertEquals(f.calls.filter(call => call === 'allocate prepaid').length, 1);
});

Deno.test('an administrator can apply part or all of the payer’s credit to a PAYG invoice', async () => {
  const f = fixture();
  f.setCredit(125);
  const approved = await f.approve((await f.preview() as any).fingerprint) as any;
  assertEquals(approved.review.quote.mode, 'payg');
  assertEquals(approved.review.prepaidAllocationCents, 34500);
  assertEquals(f.calls.includes('allocate prepaid'), false);

  const preview = await f.run('preview-manual-flight-credit') as any;
  assertEquals(preview.maxCents, 12500);
  const apply = (amountCents: number, expectedDueCents: number) =>
    f.run('apply-manual-flight-credit', { confirm: true, amountCents, expectedDueCents });

  await assertRejects(() => apply(34501, 34500), ManualFlightReviewError, 'up to the current amount due');
  await assertRejects(() => apply(12501, 34500), ManualFlightReviewError, 'Available Xero credit changed');
  assertEquals(f.calls.includes('allocate prepaid'), false);

  const partial = await apply(7500, 34500) as any;
  assertEquals(partial.review.amountDueCents, 27000);
  assertEquals(partial.review.prepaidAllocationCents, 27000);
  assertEquals(partial.review.approvedTotalCents, 34500);
  assertEquals(partial.review.quote.mode, 'payg');
  assertEquals(partial.prepaidBalance.availableCents, 5000);
  assertEquals(f.rows.flight_logs[0].payment_status, 'pending');
  await assertRejects(() => apply(5000, 34500), ManualFlightReviewError, 'invoice balance changed');

  f.setCredit(300);
  const paid = await apply(27000, 27000) as any;
  assertEquals(paid.review.amountDueCents, 0);
  assertEquals(paid.review.prepaidAllocationCents, null);
  assertEquals(paid.review.quote.mode, 'payg');
  assertEquals(f.rows.flight_logs[0].payment_status, 'paid');
  assertEquals(f.calls.filter(call => call === 'allocate prepaid').length, 2);
  assertEquals(f.rows.manual_flight_invoice_events
    .filter(row => row.action === 'credit_allocation_approved')
    .map(row => ({ mode: row.details.rateMode, contact: row.details.contactId, amount: row.details.amountCents })), [
    { mode: 'payg', contact: id(4), amount: 7500 }, { mode: 'payg', contact: id(4), amount: 27000 },
  ]);
});

Deno.test('PAYG credit is held if the payer changed or another payment is in progress', async () => {
  const f = fixture();
  await f.approve((await f.preview() as any).fingerprint);
  const apply = () => f.run('apply-manual-flight-credit', { confirm: true, amountCents: 10000, expectedDueCents: 34500 });

  f.rows.flight_logs[0].student.xero_contact_id = id(77);
  await assertRejects(apply, ManualFlightReviewError, 'linked Xero payer changed');
  f.rows.flight_logs[0].student.xero_contact_id = id(4);

  f.setPendingCollection(true);
  await assertRejects(apply, ManualFlightReviewError, 'payment is already in progress');
  assertEquals(f.calls.includes('allocate prepaid'), false);
});

Deno.test('a flight credit request reports an externally changed total as a correction, not an allocation', async () => {
  const f = fixture();
  await f.approve((await f.preview() as any).fingerprint);
  const original = f.deps.invoice;
  f.deps.invoice = async invoiceId => ({ ...await original(invoiceId), Total: 340, AmountDue: 340 });
  await assertRejects(() => f.run('apply-manual-flight-credit', {
    confirm: true, amountCents: 7300, expectedDueCents: 34500,
  }), ManualFlightReviewError, 'differs from the approved amount');
  assertEquals(f.status(), 'correction_required');
  assertEquals(f.rows.manual_flight_invoice_reviews[0].xero_amount_due_cents, 34000);
  assertEquals(f.calls.includes('allocate prepaid'), false);
});

Deno.test('flight credit stops if an external payment lands while the credit sources are being checked', async () => {
  const f = fixture();
  await f.approve((await f.preview() as any).fingerprint);
  const allocate = f.deps.allocateCredit;
  f.deps.allocateCredit = (...input) => {
    f.setInvoiceDue(300);
    return allocate(...input);
  };
  await assertRejects(() => f.run('apply-manual-flight-credit', {
    confirm: true, amountCents: 7300, expectedDueCents: 34500,
  }), ManualFlightReviewError, 'invoice balance changed');
  assertEquals(f.rows.manual_flight_invoice_reviews[0].xero_amount_due_cents, 30000);
  assertEquals(Boolean(f.rows.manual_flight_invoice_reviews[0].credit_review_required), false);
  assertEquals(f.calls.includes('allocate prepaid'), false);
});

Deno.test('flight invoice approval shows credit notes and allocates only the explicitly reviewed split', async () => {
  const f = fixture({ prepaid: true });
  f.setCredit(45);
  f.setCreditNotes(300);
  const approved = await f.approve((await f.preview() as any).fingerprint) as any;
  assertEquals(approved.prepaidBalance, { contactId: id(4), availableCents: 34500, creditNoteCents: 30000 });
  assertEquals(f.calls.includes('allocate credit note'), false);
  const ap = (creditNoteCents?: number, prepaidCents?: number) => f.run('apply-manual-flight-credit', {
    confirm: true, expectedDueCents: 34500, amountCents: 34500, creditNoteCents, prepaidCents,
  });
  await assertRejects(() => ap(), ManualFlightReviewError, 'Available Xero credit changed');
  await assertRejects(() => ap(34501), ManualFlightReviewError, 'valid amount of credit notes');
  await assertRejects(() => ap(30000, 4499), ManualFlightReviewError, 'must add up');
  f.setCredit(60);
  f.setCreditNotes(290);
  await assertRejects(() => ap(30000), ManualFlightReviewError, 'Available Xero credit changed');
  assertEquals(f.rows.manual_flight_invoice_reviews[0].credit_review_required === true, false);
  f.setCreditNotes(310);
  const paid = await ap(30000, 4500) as any;
  assertEquals(paid.review.amountDueCents, 0);
  assertEquals(paid.prepaidBalance, { contactId: id(4), availableCents: 2500, creditNoteCents: 1000 });
  const details = f.rows.manual_flight_invoice_events.find(row => row.action === 'credit_allocation_result').details;
  assertEquals(details.allocations, [{ kind: 'credit_note', amount: 300 }, { kind: 'overpayment', amount: 45 }]);
});

Deno.test('a 50/50 allocation uses the verified amount from each source', async () => {
  const f = fixture({ prepaid: true });
  f.setCredit(4000);
  f.setCreditNotes(4000);
  await f.approve((await f.preview() as any).fingerprint);
  const paid = await f.run('apply-manual-flight-credit', {
    confirm: true, expectedDueCents: 34500, amountCents: 34500, creditNoteCents: 17250, prepaidCents: 17250,
  }) as any;
  assertEquals(paid.review.amountDueCents, 0);
  assertEquals(paid.prepaidBalance, { contactId: id(4), availableCents: 765500, creditNoteCents: 382750 });
  const events = f.rows.manual_flight_invoice_events;
  const approved = events.find(row => row.action === 'credit_allocation_approved').details;
  const sources = events.filter(row => row.action === 'credit_source_allocated').map(row => row.details);
  assertEquals(sources.map(source => [source.kind, source.amount, source.attemptId]), [
    ['credit_note', 172.5, approved.attemptId], ['overpayment', 172.5, approved.attemptId],
  ]);
});

Deno.test('a partial Xero failure keeps the confirmed source in the audit and blocks a second allocation', async () => {
  const f = fixture();
  f.setCreditNotes(200);
  await f.approve((await f.preview() as any).fingerprint);
  const apply = () => f.run('apply-manual-flight-credit', {
    confirm: true, expectedDueCents: 34500, amountCents: 34500, creditNoteCents: 17250, prepaidCents: 17250,
  });
  f.interruptPrepaid();
  await assertRejects(apply, Error, 'prepaid allocation failed');
  assertEquals(f.rows.manual_flight_invoice_reviews[0].credit_review_required, true);
  const sources = f.rows.manual_flight_invoice_events.filter(row => row.action === 'credit_source_allocated');
  assertEquals(sources.length, 1);
  assertEquals(sources[0].details.allocationId, id(91));
  assertEquals(sources[0].details.kind, 'credit_note');
  assertEquals(sources[0].details.amount, 172.5);
  await assertRejects(apply, ManualFlightReviewError, 'Only an eligible approved invoice');
  await assertRejects(() => f.run('deliver-manual-flight-invoice', { confirm: true }), ManualFlightReviewError, 'Reconcile the previous credit allocation');
  assertEquals(f.calls.filter(call => call === 'allocate credit note').length, 1);
  assertEquals((await f.run('refresh-manual-flight-invoice') as any).review.amountDueCents, 17250);
});

Deno.test('PAYG can apply a credit note alone and leave the remaining invoice due', async () => {
  const f = fixture();
  f.setCredit(0);
  f.setCreditNotes(150);
  await f.approve((await f.preview() as any).fingerprint);
  const applied = await f.run('apply-manual-flight-credit', {
    confirm: true, expectedDueCents: 34500, amountCents: 15000, creditNoteCents: 15000,
  }) as any;
  assertEquals(applied.review.quote.mode, 'payg');
  assertEquals(applied.review.amountDueCents, 19500);
  assertEquals(f.calls.includes('allocate prepaid'), false);
});

Deno.test('a booked BFC instructor bills the full flight at the dual rate', async () => {
  const f = fixture({ expectedHire: 485 });
  Object.assign(f.rows.flight_logs[0], { booking: { instructor_id: id(11) }, solo_time: 0.4, dual_time: 0.6, instructor_id: id(11) });
  const preview = await f.preview() as any;
  assertEquals(preview.quote.hourlyHireBasis, 'dual');
  assertEquals(preview.quote.soloRate, 485);
  assertEquals(preview.quote.dualRate, 485);
  assertEquals(preview.quote.totalCents, 50000);
  assertEquals(preview.quote.lines.levies[0].quantity, 1);
  await f.approve(preview.fingerprint);
  assertEquals(f.rows.flight_logs[0].solo_time, 0.4);
  assertEquals(f.rows.flight_logs[0].dual_time, 0.6);

  const corrected = await f.run('preview-issued-flight-correction', {
    reviewedHourlyRates: { soloCents: 33000 }, reason: 'Bill the solo portion at solo rate',
  }) as any;
  assertEquals(corrected.correctedTotalCents, 43800);
});

Deno.test('booked instructor assignment sets hourly hire even when the log records solo time only', () => {
  const supervised = priceManualFlight({ ...flight, booking: { instructor_id: id(11) } }, rate, [levy], '2026-12-10');
  assertEquals(supervised.totalCents, 50000);
  assertEquals(priceManualFlight(flight, rate, [levy], '2026-12-10').hourlyHireBasis, 'solo');
  assertEquals(priceManualFlight({ ...flight, external_instructor_name: 'External', solo_time: 0.4, dual_time: 0.6 },
    rate, [levy], '2026-12-10').totalCents, 34500);
});

Deno.test('a lowered paid charge is closed only after its matching Xero credit note is verified', async () => {
  const f = fixture();
  const initial = await f.preview() as any;
  await f.approve(initial.fingerprint);
  f.setInvoiceDue(0);
  f.rows.flight_logs[0].flight_duration = 0.9;
  f.rows.flight_logs[0].end_tach = 100.9;
  f.rows.flight_logs[0].solo_time = 0.9;
  f.rows.manual_flight_invoice_reviews[0].status = 'correction_required';
  const reason = 'Checked the signed journey log';
  const correction = await f.run('preview-manual-flight-invoice', { reason }) as any;
  const confirm = { confirm: true, fingerprint: correction.fingerprint, reason, adjustmentReference: ' CN-345 ' };
  f.creditNotes[id(42)] = {
    CreditNoteID: id(42), CreditNoteNumber: 'CN-345', Contact: { ContactID: id(4) }, CurrencyCode: 'AUD', Type: 'ACCRECCREDIT',
    Status: 'AUTHORISED', Total: 25, Reference: 'BFC-FL-' + id(1),
  };
  await assertRejects(() => f.run('resolve-manual-flight-invoice-correction', confirm), Error, 'credit note must match');
  (f.creditNotes[id(42)] as any).Total = 34.5;
  const result = await f.run('resolve-manual-flight-invoice-correction', confirm) as any;
  assertEquals(result.review.amountDueCents, 0);
  assertEquals(result.review.approvedTotalCents, 31050);
  assertEquals(f.rows.manual_flight_invoice_adjustments[0].signed_amount_cents, -3450);
  assertEquals(f.rows.manual_flight_invoice_adjustments[0].xero_document_id, id(42));
  const lookups = f.calls.filter(call => call.startsWith('GET CreditNotes?')).map(decodeURIComponent);
  assertEquals(lookups.length, 2);
  assertEquals(lookups.every(call => call.includes(`CreditNoteNumber=="CN-345"&&Contact.ContactID==Guid("${id(4)}")&&Type=="ACCRECCREDIT"`)), true);
  assertEquals(f.calls.filter(call => call.startsWith('POST')).length, 1);
});

Deno.test('an additional Xero invoice number must match the payer, approved increase and original flight', async () => {
  const f = fixture({ prepaid: true });
  await f.approve((await f.preview() as any).fingerprint);
  f.setInvoiceDue(0);
  const fields = { reviewedHireCents: 40000, reason: 'Approved one-off hire rate' };
  const proposed = await f.run('preview-issued-flight-correction', fields) as any;
  await f.run('save-issued-flight-correction', { ...fields, confirm: true, fingerprint: proposed.fingerprint });

  const confirm = { confirm: true, adjustmentReference: 'INV-12001' };
  const adjustment = { InvoiceID: id(42), InvoiceNumber: 'INV-12001', Contact: { ContactID: id(77) },
    Status: 'AUTHORISED', CurrencyCode: 'AUD', Type: 'ACCREC', Total: 70, AmountDue: 70, Reference: 'Adjustment on INV-11650' };
  f.otherInvoices.push(adjustment);
  await assertRejects(() => f.run('resolve-manual-flight-invoice-correction', confirm), ManualFlightReviewError,
    'No Xero invoice matches that number for this payer.');
  assertEquals(f.rows.manual_flight_invoice_adjustments, []);
  adjustment.Contact.ContactID = id(4);
  adjustment.Reference = 'Unrelated charge';
  await assertRejects(() => f.run('resolve-manual-flight-invoice-correction', confirm), ManualFlightReviewError, 'reference the original');
  assertEquals(f.rows.manual_flight_invoice_adjustments, []);
  adjustment.Reference = 'Adjustment on INV-11650';
  const result = await f.run('resolve-manual-flight-invoice-correction', confirm) as any;
  assertEquals(result.review.invoiceNumber, 'INV-11650');
  assertEquals(result.review.approvedTotalCents, 41500);
  assertEquals(result.review.amountDueCents, 7000);
  assertEquals(f.rows.manual_flight_invoice_adjustments[0].xero_document_id, id(42));
  assertEquals(f.calls.filter(call => call.startsWith('POST')), ['POST Invoices?unitdp=4']);
});

Deno.test('a same-total replacement of a voided invoice can be confirmed by its Xero number', async () => {
  const f = fixture({ prepaid: true });
  await f.approve((await f.preview() as any).fingerprint);
  const original = await f.deps.invoice(id(7));
  f.rows.manual_flight_invoice_reviews[0].status = 'correction_required';
  f.otherInvoices.push({ ...original, InvoiceID: id(42), InvoiceNumber: 'INV-12002',
    Reference: 'Replacement for INV-11650' });
  const readInvoice = f.deps.invoice;
  f.deps.invoice = async invoiceId => invoiceId === id(7) ? { ...original, Status: 'VOIDED' } : await readInvoice(invoiceId);

  const reason = 'Original invoice was replaced in Xero';
  const preview = await f.run('preview-manual-flight-invoice', { reason }) as any;
  const result = await f.run('resolve-manual-flight-invoice-correction', {
    confirm: true, reason, fingerprint: preview.fingerprint, adjustmentReference: 'INV-12002',
  }) as any;
  assertEquals(result.review.invoiceId, id(42));
  assertEquals(result.review.invoiceNumber, 'INV-12002');
  assertEquals(result.review.approvedTotalCents, 34500);
  assertEquals(f.rows.manual_flight_invoice_adjustments[0].document_kind, 'replacement');
  assertEquals(f.calls.filter(call => call.startsWith('POST')), ['POST Invoices?unitdp=4']);
});

Deno.test('corrects an already settled flight charge without editing hours or writing to Xero', async () => {
  const f = fixture({ prepaid: true });
  const initial = await f.preview() as any;
  await f.approve(initial.fingerprint);
  f.setInvoiceDue(0);
  // A later fuel schedule change must not reprice an issued invoice.
  f.rows.aircraft_levies[0].amount = 20;
  const inputs = { reviewedHourlyRates: { soloCents: 30000 }, reason: 'Approved lower solo rate' };
  const proposed = await f.run('preview-issued-flight-correction', inputs) as any;
  assertEquals(proposed.originalTotalCents, 34500);
  assertEquals(proposed.correctedTotalCents, 31500);
  assertEquals(proposed.differenceCents, -3000);
  assertEquals(proposed.levyCents, 1500);
  assertEquals(f.status(), 'invoiced');

  const reviewed = await f.run('save-issued-flight-correction', { ...inputs, confirm: true, fingerprint: proposed.fingerprint }) as any;
  assertEquals(reviewed.review.status, 'correction_required');
  assertEquals(reviewed.review.approvedTotalCents, 34500);
  assertEquals(reviewed.review.chargeCorrection, { originalTotalCents: 34500, correctedTotalCents: 31500,
    differenceCents: -3000, levyCents: 1500, amountDueCents: 0, reason: inputs.reason });
  assertEquals((await f.list()).flights[0].review?.chargeCorrection, reviewed.review.chargeCorrection);
  assertEquals(f.calls.slice(-2), ['lock collection', 'release collection']);
  assertEquals(f.rows.flight_logs[0].flight_duration, 1);
  assertEquals(f.rows.flight_logs[0].solo_time, 1);
  await assertRejects(() => f.run('apply-manual-flight-credit', { confirm: true }), Error, 'Only an eligible approved invoice');

  const finish = { confirm: true, adjustmentId: id(42) };
  f.creditNotes[id(42)] = {
    CreditNoteID: id(42), Contact: { ContactID: id(4) }, CurrencyCode: 'AUD', Type: 'ACCRECCREDIT',
    Status: 'AUTHORISED', Total: 30, Reference: 'INV-unrelated',
  };
  await assertRejects(() => f.run('resolve-manual-flight-invoice-correction', finish), Error, 'credit note must match');
  (f.creditNotes[id(42)] as any).Reference = 'Overcharge on INV-11650';
  const finished = await f.run('resolve-manual-flight-invoice-correction', finish) as any;
  assertEquals(finished.review.status, 'invoiced');
  assertEquals(finished.review.approvedTotalCents, 31500);
  assertEquals(finished.review.amountDueCents, 0);
  assertEquals(finished.review.invoiceNumber, 'INV-11650');
  assertEquals(finished.review.chargeCorrection, undefined);
  assertEquals(f.rows.manual_flight_invoice_adjustments[0].signed_amount_cents, -3000);
  assertEquals(f.calls.filter(call => call.startsWith('POST')), ['POST Invoices?unitdp=4']);
  assertEquals(f.calls.includes('allocate prepaid'), false);
});

Deno.test('holds the proposed correction against a stale preview or pending payment', async () => {
  const f = fixture();
  const initial = await f.preview() as any;
  await f.approve(initial.fingerprint);
  const inputs = { reviewedHireCents: 30000, reason: 'Confirmed agreed hire price' };
  const proposed = await f.run('preview-issued-flight-correction', inputs) as any;
  const save = (changes: Record<string, unknown> = {}) => f.run('save-issued-flight-correction', {
    ...inputs, confirm: true, fingerprint: proposed.fingerprint, ...changes,
  });
  await assertRejects(() => save({ reviewedHireCents: 30001 }), Error, 'Preview and confirm');
  await assertRejects(() => save({ reason: '' }), Error, 'reason');
  f.setCollectionBusy(true);
  await assertRejects(() => save(), Error, 'already being paid');
  assertEquals(f.status(), 'invoiced');
  f.setCollectionBusy(false);
  f.setPendingCollection(true);
  await assertRejects(() => save(), Error, 'payment is already in progress');
  assertEquals(f.status(), 'invoiced');
  f.setPendingCollection(false);
  await save();
  assertEquals(f.status(), 'correction_required');
  await assertRejects(() => save(), Error, 'Preview and confirm');
});

Deno.test('stale saved corrections can be discarded and the updated flight can be reviewed', async () => {
  const f = fixture();
  const initial = await f.preview() as any;
  await f.approve(initial.fingerprint);
  const inputs = { reviewedHireCents: 30000, reason: 'Confirmed agreed hire price' };
  const proposed = await f.run('preview-issued-flight-correction', inputs) as any;
  await f.run('save-issued-flight-correction', { ...inputs, confirm: true, fingerprint: proposed.fingerprint });
  await assertRejects(() => f.run('discard-stale-issued-flight-correction', { confirm: true }), Error, 'flight details changed');

  Object.assign(f.rows.flight_logs[0], { flight_duration: 0.9, end_tach: 100.9, solo_time: 0.9 });
  assertEquals((await f.run('preview-manual-flight-invoice', { rateId: null }) as any).staleChargeCorrection, true);
  await assertRejects(() => f.run('resolve-manual-flight-invoice-correction', { confirm: true, adjustmentId: id(42) }),
    Error, 'Discard the saved proposal');
  const discarded = await f.run('discard-stale-issued-flight-correction', { confirm: true }) as any;
  assertEquals(discarded.review.status, 'correction_required');
  assertEquals(discarded.review.approvedTotalCents, 34500);
  assertEquals(discarded.review.chargeCorrection, undefined);
  const correction = await f.run('preview-manual-flight-invoice', { reason: 'Corrected tach from journey log' }) as any;
  assertEquals(correction.quote.totalCents, 31050);
  assertEquals(f.calls.filter(call => call.startsWith('POST')).length, 1);
});

Deno.test('a previously custom hire total is visible and corrected using another hire total', async () => {
  const f = fixture({ expectedHire: 300 });
  const prior = { reviewedHireCents: 30000, reason: 'Agreed fixed hire total' };
  const quoted = await f.run('preview-manual-flight-invoice', prior) as any;
  const approved = await f.approve(quoted.fingerprint, prior) as any;
  assertEquals(approved.review.quote.reviewedHireCents, 30000);
  await assertRejects(() => f.run('preview-issued-flight-correction', {
    reviewedHourlyRates: { soloCents: 27000 }, reason: 'Confirmed different hire price',
  }), Error, 'Enter the corrected hire total');
  const correction = await f.run('preview-issued-flight-correction', {
    reviewedHireCents: 27000, reason: 'Confirmed different hire price',
  }) as any;
  assertEquals(correction.correctedTotalCents, 28500);
});

Deno.test('unpaid overcharges require the matching credit note allocated to the invoice', async () => {
  const f = fixture();
  const initial = await f.preview() as any;
  await f.approve(initial.fingerprint);
  const inputs = { reviewedHireCents: 30000, reason: 'Confirmed agreed hire price' };
  const proposed = await f.run('preview-issued-flight-correction', inputs) as any;
  await f.run('save-issued-flight-correction', { ...inputs, confirm: true, fingerprint: proposed.fingerprint });
  const note = { CreditNoteID: id(42), Contact: { ContactID: id(4) }, CurrencyCode: 'AUD', Type: 'ACCRECCREDIT',
    Status: 'AUTHORISED', Total: 30, Reference: 'INV-11650',
    Allocations: [] as { Invoice: { InvoiceID: string }; Amount: number }[],
  };
  f.creditNotes[id(42)] = note;
  const confirm = { confirm: true, adjustmentId: id(42) };
  await assertRejects(() => f.run('resolve-manual-flight-invoice-correction', confirm), Error, 'allocated to the original');
  f.setInvoiceDue(315);
  note.Allocations = [{ Invoice: { InvoiceID: id(7) }, Amount: 30 }];
  const correction = await f.run('resolve-manual-flight-invoice-correction', confirm) as any;
  assertEquals(correction.review.amountDueCents, 31500);
  assertEquals(correction.review.approvedTotalCents, 31500);
  assertEquals(correction.review.status, 'invoiced');
});

Deno.test('a pre-levy historical flight needs a reviewed hire amount', async () => {
  const f = fixture();
  f.rows.flight_logs[0].start_time = '2026-12-05T10:00:00+11:00';
  f.rows.aircraft_levies = [];
  const initial = await f.run('preview-manual-flight-invoice', { rateId: undefined }) as any;
  assertEquals(initial.requiresReviewedHire, true);
  await assertRejects(() => f.preview(), FlightHireReviewError, 'no saved price');
  await assertRejects(() => f.run('preview-manual-flight-invoice', { reviewedHireCents: 34500 }), FlightHireReviewError, 'source or reason');
  await assertRejects(() => f.run('preview-manual-flight-invoice', { reviewedHireCents: 0, reason: 'Paper receipt' }), FlightHireReviewError, 'valid aircraft hire');
  await assertRejects(() => f.approve('missing-historical-price'), FlightHireReviewError, 'no saved price');
  assertEquals(f.calls, []);
  assertEquals(f.status(), undefined);
  const preview = await f.run('preview-manual-flight-invoice', { reviewedHireCents: 34500, reason: 'Paper receipt' }) as any;
  assertEquals(preview.requiresReviewedHire, true);
  assertEquals(preview.quote.totalCents, 34500);
  assertEquals(f.calls.some(call => call.startsWith('POST')), false);
});

Deno.test('a private-aircraft visitor can bill $234 for GA and $6 to scholarship on the shared contact', async () => {
  const f = fixture({ visitor: true, privateInstruction: { name: 'GA Instruction', hourly: 195, hours: 1.2 }, scholarshipCents: 600, lostResponse: true });
  // Imported visitors may have the guest placeholder as the portal pilot.
  f.rows.flight_logs[0].invoice_rate_type_id = id(5);
  f.rows.aircraft_rates.push({ flight_type_id: id(55), charge_type: 'tach', solo_rate: 0, dual_rate: 155,
    flight_types: { name: 'RAAus Instruction', active: true } });
  assertEquals((await f.list()).flights[0].suggestedRate?.name, 'GA Instruction');
  const options = await f.run('preview-manual-flight-invoice', { rateId: undefined }) as any;
  assertEquals(options.options.map((rate: any) => [rate.label, rate.dualRate]), [['GA Instruction', 195], ['RAAus Instruction', 155]]);
  await assertRejects(() => f.run('preview-manual-flight-invoice', { scholarshipCents: -100 }), Error, 'valid optional scholarship contribution');
  const approved = await f.run('preview-manual-flight-invoice', { scholarshipCents: 600 }) as any;
  assertEquals([approved.quote.hireCents, approved.quote.scholarshipCents, approved.quote.totalCents], [23400, 600, 24000]);
  assertEquals([approved.quote.mode, approved.quote.contactId], ['payg', id(14)]);
  await assertRejects(() => f.approve(approved.fingerprint, { scholarshipCents: 500 }), Error, 'billing details changed');
  assertEquals(f.calls.filter(call => call.startsWith('ensure item')), []);
  await assertRejects(() => f.approve(approved.fingerprint, { scholarshipCents: 600 }), Error, 'timed out');
  const recovered = await f.run('retry-manual-flight-invoice', { confirm: true }) as any;
  assertEquals([recovered.review.amountDueCents, recovered.review.quote.scholarshipCents], [24000, 600]);
  assertEquals(f.calls.filter(call => call.startsWith('ensure item')), ['ensure item BFC-SCHOLARSHIP']);
  assertEquals(f.calls.filter(call => call.startsWith('POST')).length, 1);
  const correction = await f.run('preview-issued-flight-correction', { reviewedHireCents: 23000, reason: 'Correct the flying charge' }) as any;
  assertEquals(correction.correctedTotalCents, 23600);
});

Deno.test('an invoice with scholarship can retry after JSONB reorders the saved mapping', async () => {
  const f = fixture({ scholarshipCents: 600, rejectOnce: 400 });
  const quote = await f.run('preview-manual-flight-invoice', { scholarshipCents: 600 }) as any;
  await assertRejects(() => f.approve(quote.fingerprint, { scholarshipCents: 600 }), Error, 'Xero rejected');
  const saved = f.rows.manual_flight_invoice_reviews[0].quote;
  saved.scholarshipLine = Object.fromEntries(Object.entries(saved.scholarshipLine).reverse());
  const result = await f.run('retry-manual-flight-invoice', { confirm: true }) as any;
  assertEquals([result.review.status, result.review.approvedTotalCents, result.review.quote.scholarshipCents], ['invoiced', 35100, 600]);
});

for (const [name, hourly, hours, totalCents] of [
  ['GA Instruction', 195, 1.1, 21450],
  ['RAAus Instruction', 155, 1.1, 17050],
] as const) {
  Deno.test(`private aircraft can invoice ${name} at its configured rate before the club fuel levy rollout`, async () => {
    const f = fixture({ privateInstruction: { name, hourly, hours } });
    const listed = (await f.list()).flights[0];
    assertEquals([listed.privateInstruction, listed.aircraft], [true, 'VH-TST']);
    const initial = await f.run('preview-manual-flight-invoice', { rateId: undefined }) as any;
    assertEquals(initial.requiresReviewedHire, false);
    assertEquals(initial.options.map((option: any) => [option.label, option.dualRate, option.requiresReviewedHire]),
      [[name, hourly, false]]);
    const preview = await f.preview() as any;
    assertEquals(preview.quote.rateName, name);
    assertEquals(preview.quote.totalCents, totalCents);
    assertEquals(preview.quote.lines, { hire: { quantity: hours, unitAmount: hourly }, levies: [] });
    assertEquals(preview.accounting, { accountCode: '280', taxType: 'OUTPUT' });
    assertEquals(f.calls.some(call => call.startsWith('POST')), false);
    const approved = await f.approve(preview.fingerprint) as any;
    assertEquals(approved.review.approvedTotalCents, totalCents);
    assertEquals(f.calls.filter(call => call.startsWith('POST')).length, 1);
  });

  Deno.test(`issued private ${name} invoices can read and apply partial account credit`, async () => {
    const f = fixture({ privateInstruction: { name, hourly, hours } });
    await f.approve((await f.preview() as any).fingerprint);
    const issued = (await f.list()).flights[0].review;
    assertEquals([issued?.quote?.mode, issued?.allowsPartialCredit, issued?.prepaidAllocationCents], ['other', true, totalCents]);

    f.setCredit(55);
    f.setCreditNotes(25);
    assertEquals(await f.run('get-manual-flight-prepaid-balance'),
      { contactId: id(4), availableCents: 8000, creditNoteCents: 2500 });
    assertEquals((await f.run('preview-manual-flight-credit') as any).maxCents, 8000);
    const inputs = { confirm: true, expectedDueCents: totalCents };
    await assertRejects(() => f.run('apply-manual-flight-credit', { ...inputs, amountCents: totalCents + 1 }),
      ManualFlightReviewError, 'current amount due');
    const result = await f.run('apply-manual-flight-credit', { ...inputs, amountCents: 7500, creditNoteCents: 2000, prepaidCents: 5500 }) as any;
    assertEquals(result.review.amountDueCents, totalCents - 7500);
    assertEquals(result.review.approvedTotalCents, totalCents);
    assertEquals(result.review.quote.mode, 'other');
    assertEquals(result.prepaidBalance, { contactId: id(4), availableCents: 500, creditNoteCents: 500 });
    assertEquals(f.calls.filter(call => call.startsWith('POST')).length, 1);
  });
}

Deno.test('custom hourly hire prices the logged solo and dual time and keeps the levy separate', async () => {
  const f = fixture({ expectedHire: 372 });
  Object.assign(f.rows.flight_logs[0], { solo_time: 0.4, dual_time: 0.6, instructor_id: id(10) });
  const body = { reviewedHourlyRates: { dualCents: 40000 }, reason: 'Agreed dual rate' };
  const preview = await f.run('preview-manual-flight-invoice', body) as any;
  assertEquals(preview.hourlyHireHours, { solo: 0.4, dual: 0.6 });
  assertEquals(preview.quote.reviewedHourlyRates, { soloCents: undefined, dualCents: 40000 });
  assertEquals(preview.quote.soloRate, 330);
  assertEquals(preview.quote.dualRate, 400);
  assertEquals(preview.quote.hireCents, 37200);
  assertEquals(preview.quote.levyCents, 1500);
  assertEquals(preview.quote.totalCents, 38700);
  assertEquals(f.status(), undefined);
  await assertRejects(() => f.approve(preview.fingerprint, { ...body, reviewedHourlyRates: { dualCents: 40100 } }), Error, 'Preview the charge again');
  assertEquals(f.status(), undefined);
  const result = await f.approve(preview.fingerprint, body) as any;
  assertEquals(result.review.approvedTotalCents, 38700);
  assertEquals(result.review.quote.reason, 'Agreed dual rate');
  assertEquals(f.calls.filter(call => call.startsWith('POST')).length, 1);
});

Deno.test('pre-levy hourly rates need an original rate and source for each charged part', async () => {
  const f = fixture();
  Object.assign(f.rows.flight_logs[0], { start_time: '2026-12-01T08:00:00+11:00',
    solo_time: 0.3, dual_time: 0.7, instructor_id: id(10) });
  f.rows.aircraft_levies = [];
  const body = { reason: 'Original pricing schedule', reviewedHourlyRates: { soloCents: 32500, dualCents: 48500 } };
  await assertRejects(() => f.run('preview-manual-flight-invoice', {
    ...body, reviewedHourlyRates: { dualCents: 48500 },
  }), FlightHireReviewError, 'each part');
  await assertRejects(() => f.run('preview-manual-flight-invoice', { ...body, reason: '' }), FlightHireReviewError, 'source or reason');
  await assertRejects(() => f.run('preview-manual-flight-invoice', { ...body, reviewedHireCents: 43700 }), FlightHireReviewError, 'either custom hourly');
  assertEquals(f.calls, []);
  const preview = await f.run('preview-manual-flight-invoice', body) as any;
  assertEquals(preview.quote.totalCents, 43700);
  assertEquals(preview.quote.lines.levies, []);
  assertEquals(f.calls.some(call => call.startsWith('POST')), false);
});

Deno.test('hourly overrides respect external instruction, non-hourly rates and approved allocations', async () => {
  const f = fixture();
  Object.assign(f.rows.flight_logs[0], { solo_time: 0, dual_time: 1, external_instructor_name: 'External instructor' });
  const body = { reviewedHourlyRates: { soloCents: 30000 }, reason: 'External hire rate' };
  const external = await f.run('preview-manual-flight-invoice', body) as any;
  assertEquals(external.hourlyHireHours, { solo: 1, dual: 0 });
  assertEquals(external.quote.totalCents, 31500);
  await assertRejects(() => f.run('preview-manual-flight-invoice', {
    ...body, reviewedHourlyRates: { dualCents: 30000 },
  }), FlightHireReviewError, 'hours being billed');
  await assertRejects(() => f.run('preview-manual-flight-invoice', {
    ...body, reviewedHourlyRates: { soloCents: 0 },
  }), FlightHireReviewError, 'positive hire amount');
  f.rows.aircraft_rates[0].charge_type = 'flat';
  await assertRejects(() => f.run('preview-manual-flight-invoice', body), FlightHireReviewError, 'custom hire total');
  const split = fixture({ split: true });
  await assertRejects(() => split.run('preview-manual-flight-invoice', body), FlightHireReviewError, 'already approved');
});

Deno.test('an invoice with the approved total still needs the verified flight date and fuel levy', () => {
  const quote = priceManualFlight(flight, rate, [levy], '2026-12-10');
  const matching = { DateString: '2026-12-10T00:00:00', LineAmountTypes: 'Inclusive', LineItems: [
    { Description: 'Hire', Quantity: 1, UnitAmount: 330 }, { Description: 'Fuel levy - VH-BIU', Quantity: 1, UnitAmount: 15 },
  ] };
  verifyManualFlightInvoiceLines(matching, { ...quote, flightDate: '2026-12-10' });
  for (const invoice of [
    { ...matching, DateString: '2026-12-11' },
    { ...matching, LineItems: [{ Description: 'Hire', Quantity: 1, UnitAmount: 345 }] },
  ]) {
    let failed = false;
    try { verifyManualFlightInvoiceLines(invoice, { ...quote, flightDate: '2026-12-10' }); } catch { failed = true; }
    assertEquals(failed, true);
  }
});

Deno.test('Xero catalogue casing verifies without accepting a different item, account or GST code', () => {
  const flightDate = '2026-12-10';
  const dueDate = '2026-12-17';
  const hire = { Description: 'Aircraft Hire Prepaid', Quantity: 1, UnitAmount: 330, AccountCode: '280',
    TaxType: 'OUTPUT', ItemCode: 'AIRCRAFT TRAINING PREPAID' };
  const fuel = { Description: 'Fuel levy - VH-BIU', Quantity: 1, UnitAmount: 15, AccountCode: '280', TaxType: 'OUTPUT' };
  const quote = { ...priceManualFlight(flight, rate, [levy], flightDate), flightDate, dueDate,
    payload: { LineItems: [hire, fuel] } };
  const issuedHire = { ...hire, ItemCode: 'Aircraft Training Prepaid' };
  const invoice = { DateString: flightDate, DueDateString: dueDate, LineAmountTypes: 'Inclusive',
    LineItems: [issuedHire, fuel] };

  verifyManualFlightInvoiceLines(invoice, quote);
  for (const mismatch of [
    { ItemCode: 'Aircraft Training Non Prepaid' }, { ItemCode: undefined }, { AccountCode: '281' }, { TaxType: 'NONE' },
  ]) {
    assertThrows(() => verifyManualFlightInvoiceLines({
      ...invoice, LineItems: [{ ...issuedHire, ...mismatch }, fuel],
    }, quote), ManualFlightReviewError, 'Check the Xero invoice line accounts, GST codes and item codes');
  }
});

Deno.test('Xero ISO and legacy .NET dates resolve to the invoice calendar day', () => {
  assertEquals(xeroFlightInvoiceDay({ DateString: '2026-12-10T00:00:00' }), '2026-12-10');
  const ms = Date.parse('2026-12-10T00:00:00+11:00');
  assertEquals(xeroFlightInvoiceDay({ Date: `/Date(${ms}+1100)/` }), '2026-12-10');
});

Deno.test('an invoiced flight corrected to November stays available for Xero reconciliation', async () => {
  const f = fixture();
  const quote = await f.preview() as any;
  await f.approve(quote.fingerprint);
  f.rows.flight_logs[0].start_time = '2026-11-30T12:00:00+11:00';
  f.rows.manual_flight_invoice_reviews[0].status = 'correction_required';
  const result = await f.run('refresh-manual-flight-invoice') as any;
  assertEquals(result.review.status, 'correction_required');
  assertEquals(result.review.invoiceNumber, 'INV-11650');
});

Deno.test('a previously approved member allocation can be invoiced with its proportional fuel levy', () => {
  const split = { proposal: { basis: 'hours' }, flight_hours: 1, gross: 345, member_amount: 172.5,
    allocations: [{ destination: 'payment', value: 0.5, amount: 172.5 }, { destination: 'maintenance', value: 0.5, amount: 172.5 }] };
  const priced = priceApprovedFlightSplit({ ...flight, charge_split_status: 'approved', charge_split_gross: 345,
    calculated_cost: 172.5, aircraft_levy_amount: 15, aircraft_levy_snapshot: [levy] }, split, rate);
  assertEquals(priced.totalCents, 17250);
  assertEquals(priced.levyCents, 750);
  assertEquals(priced.clubFundedCents, 17250);
});

Deno.test('approved split invoices include only the member amount and cap separately approved credit', async () => {
  const f = fixture({ split: true });
  const quote = await f.preview() as any;
  assertEquals(quote.quote.totalCents, 17250);
  assertEquals(quote.quote.clubFundedCents, 17250);
  await f.approve(quote.fingerprint);
  const credit = await f.run('preview-manual-flight-credit') as any;
  assertEquals(credit.maxCents, 5000);
  assertEquals(quote.quote.prepaidRequiredCents, 5000);
  await assertRejects(() => f.run('apply-manual-flight-credit', {
    confirm: true, expectedDueCents: 17250, amountCents: 5001,
  }), Error, 'full approved prepaid amount');
});

Deno.test('review reads verified credit before a rate is chosen, including for PAYG', async () => {
  const f = fixture();
  const balance = () => f.run('get-manual-flight-prepaid-balance', { rateId: undefined });
  f.setCredit(120.15);
  assertEquals(await balance(), { availableCents: 12015, creditNoteCents: 0, contactId: id(4) });
  f.setCredit(0);
  assertEquals(await balance(), { availableCents: 0, creditNoteCents: 0, contactId: id(4) });
  assertEquals(f.calls, [`GET Contacts/${id(4)}`, `read credit ${id(4)}`, `GET Contacts/${id(4)}`, `read credit ${id(4)}`]);
  assertEquals(f.rows.manual_flight_invoice_reviews.length, 0);
  assertEquals(f.rows.manual_flight_invoice_events.length, 0);
  await f.approve((await f.preview() as any).fingerprint);
  assertEquals(f.status(), 'invoiced');
});

Deno.test('credit lookup leaves an unverified contact balance unknown', async () => {
  const f = fixture();
  const student = f.rows.flight_logs[0].student;
  const balance = () => f.run('get-manual-flight-prepaid-balance');
  for (const contact of [
    { xero_contact_id: '', xero_tenant_id: id(9) },
    { xero_contact_id: id(4), xero_tenant_id: id(99) },
    { xero_contact_id: id(99), xero_tenant_id: id(9) },
  ]) {
    Object.assign(student, contact);
    assertEquals(await balance(), { availableCents: null, contactId: null });
  }
  assertEquals(f.calls, [`GET Contacts/${id(99)}`]);
});

Deno.test('an unverified top-up preserves the requested rate without issuing an underfunded prepaid invoice', async () => {
  const f = fixture({ prepaid: true });
  f.setCredit(344.99);
  f.rows.flight_logs[0].declared_topup = { amount: 1000, method: 'Bank transfer', reference: 'Transferred today', paidOn: '2026-12-10' };
  assertEquals((await f.list()).flights[0].topup, f.rows.flight_logs[0].declared_topup);
  const quote = await f.preview() as any;
  assertEquals(quote.topup.reference, 'Transferred today');
  assertEquals(quote.quote.prepaidRequiredCents, 34500);
  f.setCredit(400);
  assertEquals((await f.run('get-manual-flight-prepaid-balance') as any).availableCents, 40000);
  f.setCredit(344.99);
  await assertRejects(() => f.approve(quote.fingerprint), Error, 'Verified Xero credit is still short');
  assertEquals(f.status(), undefined);
  assertEquals(f.calls.some(call => call.startsWith('POST')), false);
  f.setCredit(345);
  await f.approve(quote.fingerprint);
  assertEquals(f.status(), 'invoiced');
});

Deno.test('an admin can keep the Pre-Paid rate with verified insufficient credit and the invoice stays unpaid', async () => {
  const f = fixture({ prepaid: true });
  f.setCredit(0);
  const quote = await f.preview() as any;
  await assertRejects(() => f.approve(quote.fingerprint, { prepaidOverrideReason: '  ok  ' }), Error, 'Enter a reason');
  await assertRejects(() => f.approve(quote.fingerprint, { prepaidOverrideReason: { text: 'Invalid reason' } }), Error, 'Enter a reason');
  assertEquals(f.calls.some(call => call.startsWith('POST')), false);

  const result = await f.approve(quote.fingerprint, { prepaidOverrideReason: '  Bank transfer expected tomorrow.  ' }) as any;
  const override = { reason: 'Bank transfer expected tomorrow.', availableCents: 0, requiredCents: 34500 };
  assertEquals(result.review.quote.prepaidOverride, override);
  assertEquals(f.rows.manual_flight_invoice_reviews[0].quote.prepaidOverride, override);
  assertEquals(result.review.amountDueCents, 34500);
  assertEquals(f.calls.filter(call => call.startsWith('POST')).length, 1);
  const credit = await f.run('preview-manual-flight-credit') as any;
  assertEquals(credit.maxCents, 0);
});

Deno.test('an approved Pre-Paid shortfall accepts verified partial credit and leaves the invoice outstanding', async () => {
  const f = fixture({ prepaid: true });
  f.setCredit(73);
  const quote = await f.preview() as any;
  const { review } = await f.approve(quote.fingerprint, { prepaidOverrideReason: 'Bank transfer expected tomorrow.' }) as any;
  assertEquals(review.allowsPartialCredit, true);
  assertEquals(review.amountDueCents, 34500);
  assertEquals(f.calls.includes('allocate prepaid'), false);

  const credit = await f.run('preview-manual-flight-credit') as any;
  assertEquals(credit.maxCents, 7300);
  const apply = () => f.run('apply-manual-flight-credit', { confirm: true, expectedDueCents: 34500, amountCents: 7300 });
  f.setCredit(72);
  await assertRejects(apply, ManualFlightReviewError, 'Available Xero credit changed.');
  f.setCredit(73);
  const result = await apply() as any;
  assertEquals(result.review.invoiceId, review.invoiceId);
  assertEquals(result.review.status, 'invoiced');
  assertEquals(result.review.invoiceStatus, 'AUTHORISED');
  assertEquals(result.review.amountDueCents, 27200);
  assertEquals(result.review.approvedTotalCents, 34500);
  assertEquals(result.review.quote.mode, 'prepaid');
  assertEquals(result.review.creditReviewRequired, false);
  assertEquals(result.prepaidBalance.availableCents, 0);
  assertEquals(f.rows.manual_flight_invoice_events.find(row => row.action === 'credit_allocation_result').details.amountDueCents, 27200);
});

Deno.test('partial credit for an approved Pre-Paid shortfall respects a split invoice cap across allocations', async () => {
  const f = fixture({ split: true });
  f.setCredit(20);
  await f.approve((await f.preview() as any).fingerprint, { prepaidOverrideReason: 'Bank transfer expected tomorrow.' });
  const apply = (expectedDueCents: number, amountCents: number) =>
    f.run('apply-manual-flight-credit', { confirm: true, expectedDueCents, amountCents });
  await apply(17250, 2000);
  f.setCredit(100);
  const credit = await f.run('preview-manual-flight-credit') as any;
  assertEquals(credit.maxCents, 3000);
  await assertRejects(() => apply(15250, 3001), ManualFlightReviewError, 'approved limit');
  const result = await apply(15250, 3000) as any;
  assertEquals(result.review.amountDueCents, 12250);
  assertEquals(result.review.prepaidAllocationCents, 0);
});

Deno.test('a Pre-Paid rate override is saved with approval and survives a definitive Xero rejection', async () => {
  const f = fixture({ prepaid: true, rejectOnce: 400 });
  f.setCredit(45);
  const quote = await f.preview() as any;
  await assertRejects(() => f.approve(quote.fingerprint, { prepaidOverrideReason: 'Approved by club administrator' }), Error, 'Xero rejected');
  const retried = await f.run('retry-manual-flight-invoice', { confirm: true }) as any;
  assertEquals(retried.review.quote.prepaidOverride.availableCents, 4500);
  assertEquals(retried.review.amountDueCents, 34500);
  assertEquals(f.calls.filter(call => call.startsWith('read credit')).length, 1);
});

Deno.test('a top-up is visible in the list independently of billing rate and cannot override a PAYG invoice', async () => {
  const f = fixture();
  const topup = { amount: 500, method: 'Bank transfer', reference: 'Transfer receipt', paidOn: '2026-12-10' };
  f.rows.flight_logs[0].declared_topup = { ...topup, recordedBy: id(3), verification: 'pending' };
  assertEquals((await f.list()).flights[0].topup, topup);
  const quote = await f.preview() as any;
  await assertRejects(() => f.approve(quote.fingerprint, { prepaidOverrideReason: 'Unexpected PAYG override' }), Error, 'only available when creating a new Pre-Paid invoice');
  assertEquals(f.calls.some(call => call.startsWith('POST')), false);
});

Deno.test('a saved Pre-Paid rate awaits approval until the deferred balance can be verified', async () => {
  const f = fixture({ prepaid: true });
  Object.assign(f.rows.flight_logs[0], { invoice_rate_type_id: id(5) });
  const listed = (await f.list()).flights[0];
  assertEquals(listed.suggestedRate, { id: id(5), name: 'Pre-Paid' });
  assertEquals(listed.review, null);
  const quote = await f.preview() as any;
  assertEquals(quote.topup, null);
  const readCredit = f.deps.creditItems;
  f.deps.creditItems = async () => { throw Object.assign(new Error('Xero is rate limiting credit checks.'), { status: 429 }); };
  await assertRejects(() => f.approve(quote.fingerprint), Error, 'Xero is rate limiting credit checks.');
  await assertRejects(() => f.approve(quote.fingerprint, { prepaidOverrideReason: 'Bank transfer is expected' }), Error, 'Xero is rate limiting credit checks.');
  assertEquals(f.status(), undefined);
  assertEquals(f.calls.some(call => call.startsWith('POST')), false);

  f.deps.creditItems = readCredit;
  f.setCredit(345);
  await f.approve(quote.fingerprint);
  assertEquals(f.status(), 'invoiced');
});

Deno.test('PAYG delivery requires a verified approved invoice and happens once', async () => {
  const f = fixture();
  const send = () => f.run('deliver-manual-flight-invoice', { confirm: true, mode: 'stripe_link' });
  await assertRejects(send, Error, 'Approve the PAYG invoice');
  await f.approve((await f.preview() as any).fingerprint);
  assertEquals(f.calls.includes('deliver stripe_link'), false);
  await send();
  await assertRejects(send, Error, 'Check the previous delivery');
  assertEquals(f.calls.filter(call => call === 'deliver stripe_link').length, 1);
});

Deno.test('an unavailable Stripe configuration leaves Xero email available', async () => {
  const f = fixture();
  await f.approve((await f.preview() as any).fingerprint);
  f.disconnectStripe();
  await assertRejects(() => f.run('deliver-manual-flight-invoice', { confirm: true, mode: 'stripe_link' }), Error, 'Stripe is not configured');
  assertEquals(f.rows.manual_flight_invoice_reviews[0].delivery, undefined);
  const result = await f.run('deliver-manual-flight-invoice', { confirm: true, mode: 'xero_email' }) as any;
  assertEquals(result.review.deliveryStatus, 'sent');
  assertEquals(f.calls.filter(call => call.startsWith('deliver ')), ['deliver xero_email']);
});

Deno.test('previews approved coding and due date, and blocks a stale preview after payment terms change', async () => {
  const f = fixture();
  f.settings.flight_invoice_due_days = 14;
  const preview = await f.preview() as any;
  assertEquals(preview.accounting, { accountCode: '280', taxType: 'OUTPUT' });
  assertEquals(preview.quote.dueDate, '2026-12-31');
  f.settings.flight_invoice_due_days = 30;
  await assertRejects(() => f.approve(preview.fingerprint), ManualFlightReviewError, 'Preview the charge again');
  assertEquals(f.status(), undefined);
  const latest = await f.preview() as any;
  await f.approve(latest.fingerprint);
  assertEquals(f.rows.manual_flight_invoice_reviews[0].quote.payload.DueDate, '2027-01-16');
});

Deno.test('missing accounting approvals are visible before the admin tries to post', async () => {
  const f = fixture();
  f.setAccountingIssue('Review this rate in Xero settings.');
  const preview = await f.preview() as any;
  assertEquals(preview.accounting, { issue: 'Review this rate in Xero settings.' });
  assertEquals(f.status(), undefined);
});

Deno.test('a manual invoice pause blocks new invoices and allows recovery of an invoice that already exists', async () => {
  const f = fixture({ lostResponse: true });
  f.settings.manual_flight_posting_enabled = false;
  const preview = await f.preview() as any;
  await assertRejects(() => f.approve(preview.fingerprint), ManualFlightReviewError, 'posting is paused');
  assertEquals(f.rows.manual_flight_invoice_reviews.length, 0);
  f.settings.manual_flight_posting_enabled = true;
  await assertRejects(() => f.approve(preview.fingerprint), Error, 'Xero timed out');
  f.settings.manual_flight_posting_enabled = false;
  await f.run('retry-manual-flight-invoice', { confirm: true });
  assertEquals(f.status(), 'invoiced');
  assertEquals(f.calls.filter(call => call.startsWith('POST')).length, 1);
});

Deno.test('ordinary review cannot link an invoice already assigned to a separate workflow', async () => {
  for (const table of ['flight_charge_shares', 'ground_session_logs', 'membership_financial_periods']) {
    const f = fixture({ existing: true });
    f.rows[table].push({ xero_invoice_id: id(40) });
    const preview = await f.preview() as any;
    assertEquals(preview.candidates, []);
    await assertRejects(() => f.approve(preview.fingerprint, { existingInvoiceId: id(40) }), ManualFlightReviewError, 'Choose an existing');
    assertEquals(f.status(), undefined);
  }
});

Deno.test('credit and delivery pauses are independent of approval', async () => {
  const prepaid = fixture({ prepaid: true });
  prepaid.settings.manual_flight_credit_enabled = false;
  await prepaid.approve((await prepaid.preview() as any).fingerprint);
  await assertRejects(() => prepaid.run('apply-manual-flight-credit', {
    confirm: true, expectedDueCents: 34500, amountCents: 34500,
  }), ManualFlightReviewError, 'allocation is paused');
  const payg = fixture();
  payg.settings.manual_flight_delivery_enabled = false;
  await payg.approve((await payg.preview() as any).fingerprint);
  await assertRejects(() => payg.run('deliver-manual-flight-invoice', {
    confirm: true, mode: 'xero_email',
  }), ManualFlightReviewError, 'delivery is paused');
  assertEquals(payg.status(), 'invoiced');
});


Deno.test('uncertain submission with no remote match cannot create another numbered invoice', async () => {
  const f = fixture({ lostResponse: true, hideIssuedInvoice: true });
  await assertRejects(async () => f.approve((await f.preview() as any).fingerprint), Error, 'Xero timed out');
  await assertRejects(() => f.run('retry-manual-flight-invoice', { confirm: true }), ManualFlightReviewError, 'still unconfirmed');
  assertEquals(f.calls.filter(call => call.startsWith('POST')).length, 1);
});

Deno.test('a definitive Xero rejection allows the approved invoice to be retried', async () => {
  const f = fixture({ rejectOnce: 400 });
  await assertRejects(async () => f.approve((await f.preview() as any).fingerprint), Error, 'Xero rejected');
  const result = await f.run('retry-manual-flight-invoice', { confirm: true }) as any;
  assertEquals(result.review.invoiceNumber, 'INV-11650');
  assertEquals(f.calls.filter(call => call.startsWith('POST')).length, 2);
});

Deno.test('an already approved fixed-number invoice still recovers without a second write', async () => {
  const f = fixture({ lostResponse: true });
  await assertRejects(async () => f.approve((await f.preview() as any).fingerprint), Error, 'Xero timed out');
  f.useLegacyNumber();
  const result = await f.run('retry-manual-flight-invoice', { confirm: true }) as any;
  assertEquals(result.review.invoiceNumber, `BFC-FL-${id(1)}`);
  assertEquals(f.calls.filter(call => call.startsWith('POST')).length, 1);
});


Deno.test('local scheduling failure allows a retry while an HTTP 503 from Xero remains uncertain', async () => {
  const local = fixture({ rejectOnce: 'local-unavailable' });
  await assertRejects(async () => local.approve((await local.preview() as any).fingerprint), Error, 'scheduling is unavailable');
  const retried = await local.run('retry-manual-flight-invoice', { confirm: true }) as any;
  assertEquals(retried.review.invoiceNumber, 'INV-11650');

  const remote = fixture({ rejectOnce: 'remote-unavailable' });
  await assertRejects(async () => remote.approve((await remote.preview() as any).fingerprint), Error, 'service is unavailable');
  await assertRejects(() => remote.run('retry-manual-flight-invoice', { confirm: true }), ManualFlightReviewError, 'still unconfirmed');
  assertEquals(remote.calls.filter(call => call.startsWith('POST')).length, 1);
});

Deno.test('one-off visitor uses one PAYG invoice with a distinct Xero reference and no shared credit', async () => {
  const f = fixture({ visitor: true });
  f.otherInvoices.push({
    InvoiceID: id(61), InvoiceNumber: 'INV-OTHER', Date: '2026-12-10', Total: 345, AmountDue: 345, Status: 'AUTHORISED',
    Contact: { ContactID: id(14) }, Type: 'ACCREC', CurrencyCode: 'AUD', Reference: 'Visitor · Another Visitor · VH-BIU',
  });
  assertEquals((await f.list()).flights[0].visitor, { usesSharedContact: true, email: 'test@example.org' });
  assertEquals(await f.run('get-manual-flight-prepaid-balance'), { availableCents: null, contactId: null });
  const preview = await f.preview() as any;
  assertEquals(preview.quote.contactName, 'BFC Visitor Flights');
  assertEquals(preview.quote.visitorReference, 'Visitor · Fixture Visitor · VH-BIU');
  assertEquals(preview.candidates, []);
  await assertRejects(() => f.approve(preview.fingerprint, { existingInvoiceId: id(61) }), Error, 'Choose an existing Xero invoice');
  const approved = await f.approve(preview.fingerprint) as any;
  assertEquals(approved.review.invoiceNumber, 'INV-11650');
  await assertRejects(() => f.run('apply-manual-flight-credit', { confirm: true }), Error, 'Only an eligible approved invoice');
  assertEquals(approved.review.prepaidAllocationCents, null);
  assertEquals(await f.run('get-manual-flight-prepaid-balance'), { availableCents: null, contactId: null });
  await assertRejects(() => f.run('deliver-manual-flight-invoice', { confirm: true, mode: 'xero_email' }), Error, 'individual payment link');
  assertEquals(f.calls.some(call => call.startsWith('read credit') || call === 'deliver xero_email'), false);
  await f.run('deliver-manual-flight-invoice', { confirm: true, mode: 'stripe_link' });
  assertEquals(f.calls.includes('deliver stripe_link'), true);
  f.rows.xero_invoice_portal_payments.push({ visitor_flight_log_id: id(1), xero_invoice_number: 'INV-11650', status: 'needs_review' });
  assertEquals((await f.list()).flights[0].visitor?.paymentNeedsReview, 'INV-11650');
  f.setInvoiceDue(0);
  assertEquals((await f.run('refresh-manual-flight-invoice') as any).review.amountDueCents, 0);
});

Deno.test('one-off visitors cannot use prepaid or a shared contact with invoice email recipients', async () => {
  const prepaid = fixture({ visitor: true, prepaid: true });
  assertEquals((await prepaid.run('preview-manual-flight-invoice', { rateId: null }) as any).options, []);
  await assertRejects(prepaid.preview, Error, 'Use PAYG or an eligible private-aircraft instruction rate');
  const f = fixture({ visitor: true });
  f.contact.EmailAddress = 'someone@example.org';
  await assertRejects(f.preview, Error, 'without a billing email or invoice recipients');
  assertEquals(f.calls.some(call => call.startsWith('POST')), false);
});

Deno.test('retains named visitor contacts and recovers an issued shared invoice once after a lost response', async () => {
  const named = fixture({ visitor: true, namedVisitor: true });
  assertEquals((await named.list()).flights[0].visitor?.usesSharedContact, false);
  const namedPreview = await named.preview() as any;
  assertEquals(namedPreview.quote.visitorReference, undefined);
  await named.approve(namedPreview.fingerprint);

  const shared = fixture({ visitor: true, lostResponse: true });
  const sharedPreview = await shared.preview() as any;
  await assertRejects(() => shared.approve(sharedPreview.fingerprint), Error, 'Xero timed out');
  const recovered = await shared.run('retry-manual-flight-invoice', { confirm: true }) as any;
  assertEquals(recovered.review.invoiceNumber, 'INV-11650');
  assertEquals(shared.calls.filter(call => call.startsWith('POST')).length, 1);
});

Deno.test('an unlinked pilot can use an active Xero contact without creating a permanent link', async () => {
  const f = fixture({ unlinked: true, alternatePayer: true });
  const contactId = id(77);
  const options = await f.run('preview-manual-flight-invoice', { rateId: undefined }) as any;
  assertEquals([options.canSelectPayer, options.needsXeroContact], [true, true]);
  await assertRejects(f.preview, ManualFlightReviewError, 'Choose an active Xero contact');
  await assertRejects(() => f.run('preview-manual-flight-invoice', { contactId: id(14) }), ManualFlightReviewError, 'Verify the payer');
  f.otherInvoices.push({ InvoiceID: id(98), Contact: { ContactID: contactId }, Status: 'AUTHORISED', Total: 345 });
  const preview = await f.run('preview-manual-flight-invoice', { contactId }) as any;
  assertEquals(preview.candidates, []);
  assertEquals(preview.quote.contactName, 'TIF');
  assertEquals(preview.quote.alternatePayerReference, 'Flight · Fixture Pilot · VH-BIU');
  await assertRejects(() => f.approve(preview.fingerprint, { contactId, existingInvoiceId: id(98) }),
    ManualFlightReviewError, 'Choose an existing Xero invoice');
  assertEquals(f.calls.filter(call => call.startsWith('POST')).length, 0);
  const issued = await f.approve(preview.fingerprint, { contactId }) as any;
  assertEquals(issued.review.quote.contactId, contactId);
  assertEquals(f.rows.flight_logs[0].student_id, id(3));
  assertEquals(f.rows.flight_logs[0].student.xero_contact_id, null);
  await assertRejects(() => f.run('deliver-manual-flight-invoice', { confirm: true }), ManualFlightReviewError);
  assertEquals((await f.run('preview-manual-flight-credit') as any).maxCents, 34500);
});

Deno.test('a linked pilot can choose a different invoice contact while guarding against an original invoice', async () => {
  const f = fixture({ alternatePayer: true });
  const contactId = id(77);
  const options = await f.run('preview-manual-flight-invoice', { rateId: undefined }) as any;
  assertEquals([options.canSelectPayer, options.needsXeroContact], [true, false]);
  const preview = await f.run('preview-manual-flight-invoice', { contactId }) as any;
  f.otherInvoices.push({
    InvoiceID: id(98), InvoiceNumber: 'INV-10005', Contact: { ContactID: id(4) }, Status: 'AUTHORISED', Total: 330,
    Url: `https://portal.bendigoflyingclub.com.au/financial-dashboard?view=flight-invoices&flight=${id(1)}`,
  });
  await assertRejects(() => f.approve(preview.fingerprint, { contactId }), ManualFlightReviewError, 'original Xero contact');
  assertEquals(f.calls.some(call => call.startsWith('POST')), false);
  f.otherInvoices.length = 0;
  const issued = await f.approve(preview.fingerprint, { contactId }) as any;
  assertEquals(issued.review.quote.contactId, contactId);
  assertEquals(f.rows.flight_logs[0].student_id, id(3));
  assertEquals(f.rows.flight_logs[0].student.xero_contact_id, id(4));
});

Deno.test('flight-log corrections retain the approved alternate contact and reference', async () => {
  const f = fixture({ unlinked: true, alternatePayer: true });
  const contactId = id(77);
  const original = await f.run('preview-manual-flight-invoice', { contactId }) as any;
  await f.approve(original.fingerprint, { contactId });
  f.setInvoiceDue(0);
  f.rows.flight_logs[0].flight_duration = 0.9;
  f.rows.flight_logs[0].end_tach = 100.9;
  f.rows.flight_logs[0].solo_time = 0.9;
  f.rows.manual_flight_invoice_reviews[0].status = 'correction_required';

  const reason = 'Checked the signed journey log';
  const correction = await f.run('preview-manual-flight-invoice', { reason }) as any;
  assertEquals(correction.quote.contactId, contactId);
  assertEquals(correction.quote.alternatePayerReference, original.quote.alternatePayerReference);
  await assertRejects(() => f.run('preview-manual-flight-invoice', { reason, contactId: id(4) }),
    ManualFlightReviewError, 'eligible unbilled flight');
  const adjustmentId = id(42);
  f.creditNotes[adjustmentId] = {
    CreditNoteID: adjustmentId, Contact: { ContactID: id(4) }, CurrencyCode: 'AUD', Type: 'ACCRECCREDIT',
    Status: 'AUTHORISED', Total: 34.5, Reference: 'Overcharge on INV-11650',
  };
  const confirm = { confirm: true, fingerprint: correction.fingerprint, reason, adjustmentId };
  await assertRejects(() => f.run('resolve-manual-flight-invoice-correction', confirm), ManualFlightReviewError, 'credit note must match');
  f.creditNotes[adjustmentId] = { ...f.creditNotes[adjustmentId] as object, Contact: { ContactID: contactId } };
  const resolved = await f.run('resolve-manual-flight-invoice-correction', confirm) as any;
  assertEquals(resolved.review.quote.contactId, contactId);
  assertEquals(resolved.review.quote.alternatePayer, true);
  assertEquals(resolved.review.approvedTotalCents, 31050);
  assertEquals(f.rows.flight_logs[0].student.xero_contact_id, null);
  assertEquals(f.calls.filter(call => call.startsWith('POST')).length, 1);
});

Deno.test('a named visitor invoice checks the chosen contact’s prepaid balance and can recover once', async () => {
  const f = fixture({ visitor: true, prepaid: true, alternatePayer: true, lostResponse: true });
  const contactId = id(77);
  const defaults = await f.run('preview-manual-flight-invoice', { rateId: undefined }) as any;
  assertEquals([defaults.canSelectPayer, defaults.needsXeroContact, defaults.options.length], [true, false, 0]);
  f.setCredit(300);
  const preview = await f.run('preview-manual-flight-invoice', { contactId }) as any;
  assertEquals(preview.options.length, 1);
  assertEquals(preview.payerBalance.contactId, contactId);
  assertEquals(preview.payerBalance.availableCents, 30000);
  await assertRejects(() => f.approve(preview.fingerprint, { contactId }), ManualFlightReviewError, 'Verified Xero credit is still short');
  f.setCredit(500);
  await assertRejects(() => f.approve(preview.fingerprint, { contactId }), Error, 'timed out');
  const recovered = await f.run('retry-manual-flight-invoice', { confirm: true }) as any;
  assertEquals(recovered.review.quote.alternatePayerReference, 'Visitor · Fixture Visitor · VH-BIU');
  assertEquals(recovered.review.quote.visitorReference, undefined);
  assertEquals(recovered.prepaidBalance, undefined);
  assertEquals(recovered.review.prepaidAllocationCents, 34500);
  await assertRejects(() => f.run('apply-manual-flight-credit', {
    confirm: true, expectedDueCents: 34500, amountCents: 10000,
  }), ManualFlightReviewError, 'Prepaid credit must cover the full approved prepaid amount');
  const result = await f.run('apply-manual-flight-credit', {
    confirm: true, expectedDueCents: 34500, amountCents: 34500,
  }) as any;
  assertEquals(result.review.amountDueCents, 0);
  assertEquals(result.prepaidBalance.contactId, contactId);
  assertEquals(f.rows.flight_logs[0].booking.casual.xero_contact_id, null);
  assertEquals(f.calls.filter(call => call.startsWith('POST')).length, 1);
  assertEquals(f.calls.some(call => call.startsWith('GET Contacts?')), false);
});

Deno.test('a returning visitor can apply separate credit sources from the named invoice contact', async () => {
  const f = fixture({ visitor: true, alternatePayer: true });
  const contactId = id(77);
  const preview = await f.run('preview-manual-flight-invoice', { contactId }) as any;
  const issued = await f.approve(preview.fingerprint, { contactId }) as any;
  assertEquals(issued.review.prepaidAllocationCents, 34500);
  f.setCredit(140);
  f.setCreditNotes(60);
  // A later casual-contact link or a contact ID in the request cannot redirect the allocation.
  f.rows.flight_logs[0].booking.casual.xero_contact_id = id(4);
  assertEquals(await f.run('get-manual-flight-prepaid-balance', { contactId: id(4) }),
    { contactId, availableCents: 20000, creditNoteCents: 6000 });
  assertEquals((await f.run('preview-manual-flight-credit') as any).maxCents, 20000);
  const payload = { confirm: true, amountCents: 14000, creditNoteCents: 4000, prepaidCents: 10000,
    expectedDueCents: 34500, contactId: id(4) };
  const settled = await f.run('apply-manual-flight-credit', payload) as any;
  assertEquals(settled.review.amountDueCents, 20500);
  assertEquals(settled.prepaidBalance, { contactId, availableCents: 6000, creditNoteCents: 2000 });
  assertEquals(f.calls.filter(call => call.startsWith('read credit')).every(call => call === `read credit ${contactId}`), true);
  assertEquals(f.rows.manual_flight_invoice_events.find(row => row.action === 'credit_allocation_approved').details.contactId, contactId);

  f.setInvoiceDue(0); // Payment already made in Xero while the portal still showed an outstanding amount.
  await assertRejects(() => f.run('apply-manual-flight-credit', { ...payload, expectedDueCents: 20500 }),
    ManualFlightReviewError, 'invoice balance changed');
  assertEquals((await f.list()).flights[0].review?.prepaidAllocationCents, null);
  assertEquals(f.calls.filter(call => call.startsWith('allocate ')), ['allocate credit note', 'allocate prepaid']);
});

Deno.test('named-contact credit is blocked when the invoice contact changes or the named contact is archived', async () => {
  const f = fixture({ visitor: true, alternatePayer: true });
  const contactId = id(77);
  const preview = await f.run('preview-manual-flight-invoice', { contactId }) as any;
  await f.approve(preview.fingerprint, { contactId });
  const apply = () => f.run('apply-manual-flight-credit', { confirm: true, amountCents: 10000, expectedDueCents: 34500 });
  f.setInvoiceContact(id(4));
  await assertRejects(apply, ManualFlightReviewError, 'Check the invoice contact');
  f.setInvoiceContact(contactId);
  f.archiveAlternate();
  assertEquals(await f.run('get-manual-flight-prepaid-balance'), { availableCents: null, contactId: null });
  await assertRejects(apply, ManualFlightReviewError, 'approved Xero contact is still active');
  assertEquals(f.calls.some(call => call.startsWith('allocate ')), false);
});

Deno.test('invoice approval rejects a contact that differs from the reviewed quote', async () => {
  const f = fixture();
  const preview = await f.preview() as any;
  assertEquals(preview.canSelectPayer, true);
  await assertRejects(() => f.approve(preview.fingerprint, { contactId: id(77) }), ManualFlightReviewError, 'billing details changed');
  assertEquals(f.calls.some(call => call.startsWith('POST')), false);
});

Deno.test('explicitly selecting the linked contact still verifies its Pre-Paid balance', async () => {
  const f = fixture({ prepaid: true });
  const preview = await f.run('preview-manual-flight-invoice', { contactId: id(4) }) as any;
  assertEquals(preview.quote.alternatePayer, undefined);
  assertEquals(preview.payerBalance.contactId, id(4));
  assertEquals(preview.payerBalance.availableCents, 50000);
});

Deno.test('visitor vouchers and recorded payments remain outside invoice creation', async () => {
  const f = fixture({ visitor: true });
  f.rows.flight_logs[0].booking.trial_flight_voucher_id = id(60);
  assertEquals((await f.list()).flights[0].hold, 'Covered by the voucher workflow.');
  await assertRejects(() => f.approve('irrelevant'), Error, 'Reconcile the existing payment or invoice first');
  delete f.rows.flight_logs[0].booking.trial_flight_voucher_id;
  f.rows.flight_logs[0].payment_status = 'paid';
  assertEquals((await f.list()).flights[0].hold, 'Review the existing payment or no-charge record first.');
  await assertRejects(() => f.approve('irrelevant'), Error, 'Reconcile the existing payment or invoice first');
});


Deno.test('approved allocation correction holds other review actions and resumes after a lost Xero response', async () => {
  const f = fixture({ prepaid: true });
  await f.approve((await f.preview() as any).fingerprint);
  const invoice = await f.deps.invoice();
  const sourceId = id(80);
  const first = id(81);
  let latestId = first;
  let allocated = 345;
  let available = 200;
  let writes = 0;
  f.deps.invoice = async () => ({
    ...invoice, AmountDue: 345 - allocated, AmountCredited: allocated, AmountPaid: 0,
    Status: allocated === 345 ? 'PAID' : 'AUTHORISED',
    Overpayments: allocated ? [{ OverpaymentID: sourceId }] : [],
  });
  f.deps.request = async ({ path, method, body }: any) => {
    if (path === 'Organisation') return { Organisations: [{}] };
    if (path === `Overpayments/${sourceId}`) return { Overpayments: [{
      OverpaymentID: sourceId, Contact: { ContactID: id(4) }, Type: 'RECEIVE-OVERPAYMENT',
      CurrencyCode: 'AUD', Status: 'AUTHORISED', RemainingCredit: available,
      Allocations: allocated ? [{ AllocationID: latestId, Invoice: { InvoiceID: invoice.InvoiceID }, Date: '2026-12-17', Amount: allocated }] : [],
    }] };
    const stored = f.rows.manual_flight_invoice_reviews[0];
    assertEquals(stored.status, 'correction_required');
    assertEquals(stored.quote.overpaymentOperation.pending, method === 'DELETE' ? 'release' : 'allocate');
    writes++;
    if (method === 'DELETE') {
      assertEquals(path, `Overpayments/${sourceId}/Allocations/${first}`);
      allocated = 0;
      available += 345;
      throw new Error('Connection lost after Xero released the credit');
    }
    assertEquals(path, `Overpayments/${sourceId}/Allocations`);
    allocated = body.Allocations[0].Amount;
    available -= allocated;
    latestId = id(82);
    return { Allocations: [{ AllocationID: latestId, Amount: allocated }] };
  };
  const request = { targetCents: 30000, reason: 'Member will pay the balance separately' };
  const checked = await f.run('preview-flight-overpayment', request) as any;
  assertEquals(checked.dueCents, 4500);
  assertEquals(writes, 0);
  await assertRejects(() => f.run('apply-flight-overpayment', { ...request, confirm: true, fingerprint: 'stale' }), Error, 'changed');
  assertEquals(writes, 0);
  await assertRejects(() => f.run('apply-flight-overpayment', { ...request, confirm: true, fingerprint: checked.fingerprint }), Error, 'Connection lost');
  assertEquals(writes, 1);
  await assertRejects(() => f.run('refresh-manual-flight-invoice'), Error, 'Resume the approved overpayment');
  await assertRejects(() => f.run('cancel-flight-overpayment', { confirm: true }), Error, 'may have been sent');
  const restored = await f.run('resume-flight-overpayment', { confirm: true }) as any;
  assertEquals(writes, 2);
  assertEquals(restored.review.amountDueCents, 4500);
  assertEquals(restored.review.approvedTotalCents, 34500);
  assertEquals(f.rows.flight_logs[0].payment_status, 'pending');
  assertEquals(f.rows.manual_flight_invoice_events.at(-1).action, 'flight_overpayment_verified');
});

Deno.test('addition from a prepaid correction is unavailable as a separate flight approval candidate', async () => {
  const f = fixture();
  f.otherInvoices.push({
    InvoiceID: id(88), InvoiceNumber: 'INV-10003', Date: '2026-12-10', Total: 345, Status: 'AUTHORISED',
    Reference: 'INV-10002 / flight correction f48e8c28421348e2',
  });
  const preview = await f.preview() as any;
  assertEquals(preview.candidates, []);
  assertEquals(f.calls.some(call => call.startsWith('POST')), false);
});


const replacementInputs = { contactId: id(77), rateId: id(79), reviewedHireCents: 25000, reason: 'Legacy 60-minute trial flight' };
const voidInput = { confirm: true, invoiceId: id(7), reason: 'Originally billed to the pilot' };
async function issuedReplacementFixture(visitor = false) {
  const f = fixture({ prepaid: !visitor, visitor });
  f.rows.flight_types.push({ id: id(79), name: '60 min Gift voucher', active: true, xero_item_code: 'AIRCRAFT TRAINING TIF 60' });
  f.rows.aircraft_rates.push({ flight_type_id: id(79), flight_types: { name: '60 min Gift voucher', active: true },
    charge_type: 'flat', solo_rate: 300, dual_rate: 300 });
  await f.approve((await f.preview() as any).fingerprint);
  return f;
}

Deno.test('voids the unpaid invoice and posts the reviewed $250 trial invoice to an alternate contact', async () => {
  const f = await issuedReplacementFixture();
  assertEquals((await f.list()).flights[0].review?.canVoid, true);
  await assertRejects(() => f.run('issue-flight-replacement', { ...replacementInputs, confirm: true }),
    ManualFlightReviewError, 'Verify the original invoice was voided');
  const voided = await f.run('void-manual-flight-invoice', voidInput) as any;
  assertEquals(voided.review.replacement.stage, 'voided');
  assertEquals(voided.review.invoiceStatus, 'VOIDED');
  assertEquals(voided.review.invoiceId, id(7));
  const preview = await f.run('preview-flight-replacement', replacementInputs) as any;
  assertEquals(preview.quote.totalCents, 25000);
  assertEquals(preview.quote.levyCents, 0);
  assertEquals(preview.quote.contactName, 'TIF');
  assertEquals(preview.accounting.accountCode, '280.1');
  await assertRejects(() => f.run('issue-flight-replacement', { ...replacementInputs, reviewedHireCents: 26000,
    fingerprint: preview.fingerprint, confirm: true }), ManualFlightReviewError, 'details changed');
  const issued = await f.run('issue-flight-replacement', { ...replacementInputs, fingerprint: preview.fingerprint, confirm: true }) as any;
  assertEquals(issued.review.invoiceNumber, 'INV-11651');
  assertEquals(issued.review.amountDueCents, 25000);
  assertEquals(issued.review.quote.alternatePayer, true);
  assertEquals(issued.review.replacedInvoices, [{ id: id(7), number: 'INV-11650' }]);
  assertEquals(f.rows.flight_logs[0].student_id, id(3));
  assertEquals(f.rows.flight_logs[0].student.xero_contact_id, id(4));
  assertEquals(f.calls.includes('allocate prepaid'), false);
  assertEquals(f.calls.filter(call => call.startsWith('POST Invoices')).length, 3);
});

Deno.test('an unpaid invoice can change contact and retain its approved hire and levy', async () => {
  const f = await issuedReplacementFixture();
  await f.run('void-manual-flight-invoice', voidInput);
  assertEquals((await f.run('preview-flight-replacement', { rateId: undefined }) as any).originalTotalCents, 34500);
  f.rows.aircraft_rates[0].solo_rate = 350;
  f.rows.aircraft_levies[0].amount = 20;
  const fields = { contactId: id(77), keepApprovedCharge: true };
  const preview = await f.run('preview-flight-replacement', fields) as any;
  assertEquals([preview.quote.hireCents, preview.quote.levyCents, preview.quote.totalCents], [33000, 1500, 34500]);
  const approve = () => f.run('issue-flight-replacement', { ...fields, fingerprint: preview.fingerprint, confirm: true });
  f.setCredit(344.99);
  await assertRejects(approve, ManualFlightReviewError, 'Verified Xero credit is still short');
  f.setCredit(345);
  const issued = await approve() as any;
  assertEquals([issued.review.quote.contactId, issued.review.quote.mode, issued.review.amountDueCents], [id(77), 'prepaid', 34500]);
  assertEquals(f.rows.flight_logs[0].student_id, id(3));
  assertEquals(f.rows.flight_logs[0].student.xero_contact_id, id(4));
});

Deno.test('an unpaid shared visitor invoice can be replaced under a named contact', async () => {
  const f = await issuedReplacementFixture(true);
  assertEquals((await f.list()).flights[0].review?.canVoid, true);
  await f.run('void-manual-flight-invoice', voidInput);
  const options = await f.run('preview-flight-replacement', { rateId: undefined }) as { options: { id: string }[] };
  assertEquals(options.options?.some(option => option.id === id(79)), true);
  const preview = await f.run('preview-flight-replacement', replacementInputs) as any;
  const issued = await f.run('issue-flight-replacement', { ...replacementInputs, fingerprint: preview.fingerprint, confirm: true }) as any;
  assertEquals(issued.review.quote.contactId, id(77));
  assertEquals((await f.list()).flights[0].visitor?.usesSharedContact, false);
  assertEquals(f.rows.flight_logs[0].booking.guest_name, 'Fixture Visitor');
});

Deno.test('a paid, partially credited or locally receipted invoice cannot be voided', async () => {
  const f = await issuedReplacementFixture();
  f.setInvoiceCredits(1);
  await assertRejects(() => f.run('void-manual-flight-invoice', voidInput), ManualFlightReviewError, 'payment, credit or changed balance');
  f.setInvoiceCredits(0);
  f.setInvoiceDue(0);
  await assertRejects(() => f.run('void-manual-flight-invoice', voidInput), ManualFlightReviewError, 'payment, credit or changed balance');
  f.setInvoiceDue(345);
  f.rows.account_transactions.push({ id: id(80), flight_log_id: id(1), verified_status: 'verified' });
  await assertRejects(() => f.run('void-manual-flight-invoice', voidInput), ManualFlightReviewError, 'payment already recorded');
  assertEquals(f.calls.filter(call => call === `POST Invoices/${id(7)}`).length, 0);
  assertEquals(f.rows.manual_flight_invoice_reviews[0].status, 'invoiced');
});

Deno.test('recovers interrupted void and replacement without repeating either Xero write', async () => {
  const f = await issuedReplacementFixture();
  f.interruptVoid();
  await assertRejects(() => f.run('void-manual-flight-invoice', voidInput), Error, 'Response lost after void');
  assertEquals(f.rows.manual_flight_invoice_reviews[0].quote.replacement.stage, 'voiding');
  await assertRejects(() => f.run('refresh-manual-flight-invoice'), ManualFlightReviewError, 'Continue the void or replacement');
  await f.run('void-manual-flight-invoice', voidInput);
  assertEquals(f.calls.filter(call => call === `POST Invoices/${id(7)}`).length, 1);
  const preview = await f.run('preview-flight-replacement', replacementInputs) as any;
  f.interruptReplacement();
  await assertRejects(() => f.run('issue-flight-replacement', { ...replacementInputs, fingerprint: preview.fingerprint, confirm: true }),
    Error, 'Response lost after replacement');
  assertEquals(f.rows.manual_flight_invoice_reviews[0].quote.replacement.stage, 'issuing');
  assertEquals(f.status(), 'issuing'); // The database guard freezes billing fields until recovery.
  const recovered = await f.run('recover-flight-replacement', { confirm: true }) as any;
  assertEquals(recovered.review.invoiceNumber, 'INV-11651');
  assertEquals(f.calls.filter(call => call === 'POST Invoices?unitdp=4').length, 2);
});

Deno.test('a replacement cannot be issued to an archived contact or against an unapproved mapping', async () => {
  const f = await issuedReplacementFixture();
  await f.run('void-manual-flight-invoice', voidInput);
  f.setAccountingIssue('Accounting review required for the 60 minute trial item.');
  await assertRejects(() => f.run('preview-flight-replacement', replacementInputs), ManualFlightReviewError, 'Accounting review required');
  f.archiveAlternate();
  await assertRejects(() => f.run('preview-flight-replacement', replacementInputs), ManualFlightReviewError, 'Verify the payer');
  assertEquals(f.calls.filter(call => call === 'POST Invoices?unitdp=4').length, 1);
});

async function editableXeroInvoice(status: 'DRAFT' | 'AUTHORISED' | 'PAID', funded = false, visitor = false, trial = false) {
  const f = trial ? fixture({ visitor: true, alternatePayer: true, expectedHire: 250, fuel: 10 })
    : fixture({ prepaid: !visitor, visitor });
  if (trial) {
    f.rows.flight_types.push({ id: id(79), name: '60 min Gift voucher', active: true, xero_item_code: 'AIRCRAFT TRAINING TIF 60' });
    f.rows.aircraft_rates.push({ flight_type_id: id(79), flight_types: { name: '60 min Gift voucher', active: true },
      charge_type: 'flat', solo_rate: 300, dual_rate: 300 });
    const fields = { contactId: id(77), reviewedHourlyRates: { soloCents: 25000 }, reason: 'Agreed price' };
    await f.approve((await f.run('preview-manual-flight-invoice', fields) as any).fingerprint, fields);
  } else await f.approve((await f.preview() as any).fingerprint);
  const local = f.rows.manual_flight_invoice_reviews[0];
  const invoice = await f.deps.invoice(local.xero_invoice_id);
  invoice.Status = local.xero_invoice_status = status;
  invoice.AmountPaid = 0;
  invoice.LineItems = invoice.LineItems.map((line: any, index: number) => ({ ...line, LineItemID: id(210 + index) }));
  const credit = [
    { collection: 'Overpayments', key: 'OverpaymentID', sourceId: id(220), allocationId: id(221), amount: 200, deleted: false },
    { collection: 'CreditNotes', key: 'CreditNoteID', sourceId: id(222), allocationId: id(223), amount: 95, deleted: false },
    { collection: 'Prepayments', key: 'PrepaymentID', sourceId: id(224), allocationId: id(225), amount: 50, deleted: false },
  ];
  const project = () => {
    for (const source of credit) {
      invoice[source.collection] = funded && !source.deleted ? [{ [source.key]: source.sourceId }] : [];
    }
    invoice.AmountCredited = funded ? credit.filter(source => !source.deleted).reduce((sum, source) => sum + source.amount, 0) : 0;
    invoice.AmountDue = invoice.Total - invoice.AmountCredited - invoice.AmountPaid;
  };
  project();
  local.xero_amount_due_cents = Math.round(invoice.AmountDue * 100);
  let lostRelease = false;
  let lostEdit = false;
  let locked = false;
  const writes: string[] = [];
  const previous = f.deps.request;
  f.deps.invoice = async () => structuredClone(invoice);
  f.deps.request = async args => {
    if (args.path === 'Organisation') return { Organisations: [locked ? { PeriodLockDate: '2026-12-15' } : {}] };
    for (const source of credit) {
      if (args.path === `${source.collection}/${source.sourceId}`) return { [source.collection]: [{
        [source.key]: source.sourceId, Contact: invoice.Contact, Status: 'AUTHORISED', CurrencyCode: 'AUD',
        Allocations: source.deleted ? [] : [{ AllocationID: source.allocationId, Amount: source.amount,
          Invoice: { InvoiceID: invoice.InvoiceID }, Date: '2026-12-11' }],
      }] };
      if (args.path === `${source.collection}/${source.sourceId}/Allocations/${source.allocationId}` && args.method === 'DELETE') {
        assertEquals(source.deleted, false);
        writes.push('release ' + source.collection);
        source.deleted = true;
        invoice.Status = 'AUTHORISED';
        project();
        if (lostRelease) { lostRelease = false; throw new Error('Response lost after credit release'); }
        return { IsDeleted: true };
      }
    }
    if (args.path === `Invoices/${invoice.InvoiceID}?unitdp=4` && args.method === 'POST') {
      assertEquals(invoice.AmountCredited, 0);
      const payload = args.body.Invoices[0];
      assertEquals(payload.InvoiceID, invoice.InvoiceID);
      assertEquals(payload.Status, status === 'DRAFT' ? 'DRAFT' : 'AUTHORISED');
      assertEquals(payload.LineAmountTypes, 'Inclusive');
      if (!trial) assertEquals(payload.LineItems[1].UnitAmount, 15);
      assertEquals(payload.LineItems[0].LineItemID, invoice.LineItems[0].LineItemID);
      writes.push('edit invoice');
      invoice.LineItems = payload.LineItems;
      invoice.Total = payload.LineItems.reduce((sum: number, line: any) => sum + line.Quantity * line.UnitAmount, 0);
      project();
      if (lostEdit) { lostEdit = false; throw new Error('Response lost after invoice edit'); }
      return { Invoices: [invoice] };
    }
    return previous(args);
  };
  const fields = { reviewedHourlyRates: { soloCents: 31500 }, reason: 'Correct the agreed hire rate' };
  const preview = () => f.run('preview-flight-invoice-edit', fields) as Promise<any>;
  const submit = async () => f.run('submit-flight-invoice-edit', { ...fields, confirm: true, fingerprint: (await preview()).fingerprint }) as Promise<any>;
  return { ...f, local, invoice, writes, previewEdit: preview, submitEdit: submit,
    lockPeriod: () => { locked = true; },
    loseRelease: () => { lostRelease = true; },
    loseEdit: () => { lostEdit = true; } };
}

Deno.test('an unapproved Xero draft is edited and stays unapproved', async () => {
  const f = await editableXeroInvoice('DRAFT');
  assertEquals((await f.previewEdit()).draft, true);
  assertEquals(f.writes, []);
  const saved = await f.submitEdit();
  assertEquals(f.writes, ['edit invoice']);
  assertEquals(saved.review.invoiceStatus, 'DRAFT');
  assertEquals(saved.review.approvedTotalCents, 33000);
  assertEquals(saved.review.invoiceEdit, undefined);
  assertEquals(saved.review.prepaidAllocationCents, null);
  assertEquals((await f.run('refresh-manual-flight-invoice') as any).review.invoiceStatus, 'DRAFT');
});

Deno.test('an unpaid shared visitor invoice can be edited with its verified Xero reference', async () => {
  const f = await editableXeroInvoice('AUTHORISED', false, true);
  const originalReference = f.invoice.Reference;
  f.invoice.Reference = 'Another visitor';
  await assertRejects(() => f.previewEdit(), ManualFlightReviewError, 'reference must identify');
  assertEquals(f.writes, []);
  f.invoice.Reference = originalReference;
  assertEquals((await f.submitEdit()).review.invoiceEdit.phase, 'awaiting_approval');
  const approved = await f.run('approve-flight-invoice-edit', { confirm: true }) as any;
  assertEquals(approved.review.quote.visitorReference, originalReference);
  assertEquals(approved.review.prepaidAllocationCents, null);
  assertEquals(f.writes, ['edit invoice']);
});

Deno.test('an approved invoice with no credit waits for admin re-approval and retains the invoice ID', async () => {
  const f = await editableXeroInvoice('AUTHORISED');
  f.settings.manual_flight_posting_enabled = false;
  const staged = await f.submitEdit();
  assertEquals(staged.review.invoiceEdit.phase, 'awaiting_approval');
  assertEquals(f.writes, []);
  await assertRejects(() => f.run('resume-flight-invoice-edit', { confirm: true }), ManualFlightReviewError, 'administrator must approve');
  await assertRejects(() => f.run('apply-manual-flight-credit', { confirm: true }), ManualFlightReviewError, 'Continue the saved invoice edit');
  await assertRejects(() => f.run('approve-flight-invoice-edit', { confirm: true }), ManualFlightReviewError, 'is paused');
  f.settings.manual_flight_posting_enabled = true;
  const applied = await f.run('approve-flight-invoice-edit', { confirm: true }) as any;
  assertEquals(applied.review.invoiceId, id(7));
  assertEquals(applied.review.invoiceStatus, 'AUTHORISED');
  assertEquals(applied.review.amountDueCents, 33000);
  assertEquals(f.writes, ['edit invoice']);
});

Deno.test('a funded invoice releases the original credit sources, waits for approval and recovers both lost responses', async () => {
  const f = await editableXeroInvoice('PAID', true);
  assertEquals((await f.previewEdit()).creditCents, 34500);
  f.loseRelease();
  await assertRejects(f.submitEdit, Error, 'Response lost after credit release');
  const staged = await f.run('resume-flight-invoice-edit', { confirm: true }) as any;
  assertEquals(staged.review.invoiceEdit, { phase: 'awaiting_approval', creditCents: 34500, releasedCents: 34500 });
  assertEquals(f.writes, ['release Overpayments','release CreditNotes','release Prepayments']);
  assertEquals(f.invoice.Total, 345);
  f.loseEdit();
  await assertRejects(() => f.run('approve-flight-invoice-edit', { confirm: true }), Error, 'Response lost after invoice edit');
  const completed = await f.run('resume-flight-invoice-edit', { confirm: true }) as any;
  assertEquals(completed.review.invoiceEdit, undefined);
  assertEquals(completed.review.amountDueCents, 33000);
  assertEquals(completed.review.prepaidAllocationCents, 33000);
  assertEquals(f.writes, ['release Overpayments','release CreditNotes','release Prepayments','edit invoice']);
  assertEquals(f.rows.manual_flight_invoice_events.filter(row => row.action === 'invoice_edit_credit_released').length, 3);
  assertEquals(f.rows.manual_flight_invoice_events.filter(row => row.action === 'invoice_edit_approved').length, 1);
  assertEquals(f.rows.manual_flight_invoice_events.filter(row => row.action === 'invoice_edit_verified').length, 1);
  assertEquals(f.calls.includes('allocate prepaid'), false);
});

Deno.test('a paid invoice can return credit and be edited after only the logged end time changed', async () => {
  const f = await editableXeroInvoice('PAID', true);
  const log = f.rows.flight_logs[0];
  log.end_time = new Date(new Date(log.end_time).getTime() - 15 * 60 * 1000).toISOString();
  f.local.status = 'correction_required';
  const preview = await f.run('preview-manual-flight-invoice', { rateId: null }) as any;
  assertEquals(preview.canEditAfterEndTimeChange, true);

  const originalDuration = log.flight_duration;
  log.flight_duration = 1.2;
  assertEquals((await f.run('preview-manual-flight-invoice', { rateId: null }) as any).canEditAfterEndTimeChange, false);
  await assertRejects(f.previewEdit, ManualFlightReviewError, 'Check the original invoice and flight details');
  assertEquals(f.writes, []);
  log.flight_duration = originalDuration;

  const fields = { reviewedHireCents: 52000, reason: 'One-off dual hire rate' };
  const proposal = await f.run('preview-flight-invoice-edit', fields) as any;
  assertEquals(proposal.creditCents, 34500);
  assertEquals(proposal.correctedTotalCents, 53500);
  const staged = await f.run('submit-flight-invoice-edit', { ...fields, fingerprint: proposal.fingerprint, confirm: true }) as any;
  assertEquals(staged.review.invoiceEdit.phase, 'awaiting_approval');
  const applied = await f.run('approve-flight-invoice-edit', { confirm: true }) as any;
  assertEquals(applied.review.invoiceId, id(7));
  assertEquals(applied.review.amountDueCents, 53500);
  assertEquals(f.rows.manual_flight_invoice_reviews[0].quote.basis[5], new Date(log.end_time).getTime() / 1000);
  assertEquals(f.writes, ['release Overpayments', 'release CreditNotes', 'release Prepayments', 'edit invoice']);
  assertEquals(f.calls.includes('allocate prepaid'), false);
});

Deno.test('a linked booking change requires a new charge review before editing the existing invoice', async () => {
  const f = await editableXeroInvoice('PAID', true);
  const log = f.rows.flight_logs[0];
  log.end_time = new Date(new Date(log.end_time).getTime() - 15 * 60 * 1000).toISOString();
  f.local.status = 'correction_required';
  f.local.quote.bookingChangeRequiresReview = true;

  const preview = await f.run('preview-manual-flight-invoice', { rateId: null }) as any;
  assertEquals(preview.review.quote.bookingChangeRequiresReview, true);
  assertEquals(preview.canEditAfterEndTimeChange, false);
  await assertRejects(f.previewEdit, ManualFlightReviewError, 'Check the original invoice and flight details');
  assertEquals(f.writes, []);
});

Deno.test('confirming a zero-difference end-time correction keeps the issued lines available for editing', async () => {
  const f = await editableXeroInvoice('PAID', true);
  const log = f.rows.flight_logs[0];
  log.end_time = new Date(new Date(log.end_time).getTime() - 15 * 60 * 1000).toISOString();
  f.local.status = 'correction_required';
  const issuedPayload = structuredClone(f.local.quote.payload);
  const originalDueDate = f.local.quote.dueDate;
  const originalDay = f.deps.day;
  f.deps.day = date => date ? originalDay(date) : '2026-12-21';
  const reason = 'Recorded end time corrected';
  const preview = await f.run('preview-manual-flight-invoice', { reason }) as any;
  assertNotEquals(preview.quote.dueDate, originalDueDate);
  await f.run('resolve-manual-flight-invoice-correction', { reason, confirm: true, fingerprint: preview.fingerprint });
  assertEquals(f.rows.manual_flight_invoice_reviews[0].quote.payload, issuedPayload);
  assertEquals(f.rows.manual_flight_invoice_reviews[0].quote.dueDate, originalDueDate);
  assertEquals((await f.previewEdit()).creditCents, 34500);
  assertEquals(f.writes, []);
});

Deno.test('in-place edits stop for locked periods and cash payments before any Xero changes', async () => {
  const f = await editableXeroInvoice('AUTHORISED');
  f.lockPeriod();
  await assertRejects(f.previewEdit, ManualFlightReviewError, 'locked Xero period');
  f.invoice.AmountPaid = 12;
  await assertRejects(f.previewEdit, ManualFlightReviewError, 'cash or bank payment');
  assertEquals(f.writes, []);
});

Deno.test('a saved balance can inform the review but cannot authorise an invoice or spend credit', async () => {
  const f = fixture({ prepaid: true });
  const refreshes: boolean[] = [];
  Object.assign(f.deps, { displayBalance: (contact: string, refresh: boolean) => {
    refreshes.push(refresh);
    return { tenant_id: id(9), contact_id: contact, checked_at: '2026-12-23T00:00:00Z',
      overpayment_cents: 60000, prepayment_cents: 100, credit_note_cents: 200, outstanding_cents: 0 };
  } });
  const saved = await f.run('get-manual-flight-prepaid-balance') as any;
  assertEquals(saved.availableCents, 60300);
  assertEquals(saved.creditNoteCents, 200);
  assertEquals(saved.checkedAt, '2026-12-23T00:00:00Z');
  await f.run('get-manual-flight-prepaid-balance', { forceRefresh: true });
  assertEquals(refreshes, [false, true]);
  assertEquals(f.calls, []);
  f.setCredit(0);
  const preview = await f.preview() as any;
  await assertRejects(() => f.approve(preview.fingerprint), Error, 'credit is still short');
  f.setCredit(400);
  await f.approve(preview.fingerprint);
  f.setCredit(1);
  await assertRejects(() => f.run('apply-manual-flight-credit', { confirm: true, expectedDueCents: 34500, amountCents: 34500 }),
    Error, 'Available Xero credit changed');
  assertEquals(f.calls.includes('allocate prepaid'), false);
  assertEquals(refreshes, [false, true]);
});

const trialEdit = { trialFlight: true, rateId: id(79), reviewedHireCents: 25000, reason: 'Legacy trial price, no fuel levy' };

Deno.test('a visitor PAYG invoice can be reclassified as a $250 trial flight on the same TIF contact', async () => {
  const f = await editableXeroInvoice('AUTHORISED', false, true, true);
  const before = structuredClone(f.invoice);
  const refreshed = await f.run('refresh-manual-flight-invoice') as any;
  assertEquals(refreshed.review.canVoid, true);
  assertEquals(refreshed.review.quote.fuelLevyCents, 1000);
  const choices = await f.run('preview-manual-flight-invoice', { rateId: undefined }) as any;
  assertEquals(choices.options.find((row: any) => row.id === id(79)).trialEdit, true);
  const preview = await f.run('preview-flight-invoice-edit', trialEdit) as any;
  assertEquals([preview.originalTotalCents, preview.correctedTotalCents, preview.levyCents, preview.accountCode],
    [26000, 25000, 0, '280.1']);
  const submitted = await f.run('submit-flight-invoice-edit', { ...trialEdit, fingerprint: preview.fingerprint, confirm: true }) as any;
  assertEquals(submitted.review.canVoid, false);
  assertEquals(submitted.review.chargeCorrection.itemCode, 'AIRCRAFT TRAINING TIF 60');
  assertEquals(f.writes, []);
  const result = await f.run('approve-flight-invoice-edit', { confirm: true }) as any;
  assertEquals(f.writes, ['edit invoice']);
  assertEquals(result.review.quote.rateId, id(79));
  assertEquals(result.review.quote.contactId, id(77));
  assertEquals(result.review.invoiceId, before.InvoiceID);
  assertEquals(result.review.invoiceNumber, before.InvoiceNumber);
  assertEquals(f.invoice.Reference, before.Reference);
  assertEquals(f.invoice.Total, 250);
  assertEquals(f.invoice.LineItems, [{ ...before.LineItems[0], Description: '60 min Gift voucher',
    ItemCode: 'AIRCRAFT TRAINING TIF 60', AccountCode: '280.1', UnitAmount: 250, Quantity: 1 }]);
  assertEquals(f.rows.manual_flight_invoice_events.some(row => row.action === 'invoice_edit_submitted' &&
    row.details.originalLevyCents === 1000 && row.details.revisedLevyCents === 0), true);
});

Deno.test('removing fuel alone reduces the balance, while an identical edit is still rejected', async () => {
  const f = await editableXeroInvoice('AUTHORISED', false, true, true);
  const fields = { reviewedHireCents: 25000, reason: 'Agreed charge excludes fuel' };
  await assertRejects(() => f.run('preview-flight-invoice-edit', fields), ManualFlightReviewError, 'Remove fuel levy');
  const edit = { ...fields, removeFuelLevy: true };
  const preview = await f.run('preview-flight-invoice-edit', edit) as any;
  assertEquals(preview.differenceCents, -1000);
  await f.run('submit-flight-invoice-edit', { ...edit, fingerprint: preview.fingerprint, confirm: true });
  await f.run('approve-flight-invoice-edit', { confirm: true });
  assertEquals(f.invoice.AmountDue, 250);
  assertEquals(f.invoice.LineItems.length, 1);
  assertEquals(f.invoice.LineItems[0].AccountCode, '280');
});

Deno.test('same-total edits verify the changed lines and recover a lost Xero response without reposting', async () => {
  const f = await editableXeroInvoice('AUTHORISED', false, true, true);
  const fields = { ...trialEdit, reviewedHireCents: 26000 };
  const preview = await f.run('preview-flight-invoice-edit', fields) as any;
  assertEquals(preview.differenceCents, 0);
  await f.run('submit-flight-invoice-edit', { ...fields, fingerprint: preview.fingerprint, confirm: true });
  f.loseEdit();
  await assertRejects(() => f.run('approve-flight-invoice-edit', { confirm: true }), Error, 'Response lost');
  const restored = await f.run('resume-flight-invoice-edit', { confirm: true }) as any;
  assertEquals(restored.review.quote.levyCents, 0);
  assertEquals(f.invoice.Total, 260);
  assertEquals(f.invoice.LineItems.length, 1);
  assertEquals(f.writes, ['edit invoice']);
});

Deno.test('trial edits reject missing approval, shared visitor contacts, changed mappings and stale previews', async () => {
  const shared = await editableXeroInvoice('AUTHORISED', false, true);
  await assertRejects(() => shared.run('preview-flight-invoice-edit', trialEdit), ManualFlightReviewError, 'eligible trial');
  const f = await editableXeroInvoice('AUTHORISED', false, true, true);
  f.setAccountingIssue('Mapping unapproved');
  await assertRejects(() => f.run('preview-flight-invoice-edit', trialEdit), ManualFlightReviewError, 'unapproved');
  f.setAccountingIssue('');
  const preview = await f.run('preview-flight-invoice-edit', trialEdit) as any;
  const submit = { ...trialEdit, fingerprint: preview.fingerprint, confirm: true };
  await assertRejects(() => f.run('submit-flight-invoice-edit', { ...submit, reviewedHireCents: 24500 }),
    ManualFlightReviewError, 'Preview the edit again');
  await f.run('submit-flight-invoice-edit', submit);
  f.deps.confirmAccounting = async () => ({ accountCode: '280', taxType: 'OUTPUT', tracking: [] });
  await assertRejects(() => f.run('approve-flight-invoice-edit', { confirm: true }), ManualFlightReviewError, 'accounting changed');
  assertEquals(f.writes, []);
});

Deno.test('fuel removal preserves other levies, scholarship, live line IDs and tracking even with reordered lines', async () => {
  const f = await editableXeroInvoice('AUTHORISED', false, true, true);
  const quote = f.local.quote;
  const landing = { Description: 'Landing fee - VH-BIU', Quantity: 1, UnitAmount: 5, AccountCode: '280', TaxType: 'OUTPUT' };
  const gift = { Description: 'BFC Scholarship Contribution', Quantity: 1, UnitAmount: 4,
    AccountCode: '815', TaxType: 'BASEXCLUDED', ItemCode: 'BFC-SCHOLARSHIP' };
  quote.scholarshipCents = 400;
  quote.scholarshipLine = gift;
  quote.lines.levies.push({ name: 'Landing fee', quantity: 1, unitAmount: 5 });
  quote.levyCents = 1500;
  quote.totalCents = f.local.xero_amount_due_cents = 26900;
  quote.payload.LineItems.push(landing, gift);
  f.invoice.LineItems[0].Tracking = [{ Name: 'Aircraft', Option: 'VH-BIU' }];
  f.invoice.LineItems.unshift({ ...gift, LineItemID: id(310) }, { ...landing, LineItemID: id(311) });
  f.invoice.Total = f.invoice.AmountDue = 269;
  const input = { removeFuelLevy: true, reviewedHireCents: 25000, reason: 'Remove only fuel' };
  const preview = await f.run('preview-flight-invoice-edit', input) as any;
  assertEquals(preview.correctedTotalCents, 25900);
  await f.run('submit-flight-invoice-edit', { ...input, confirm: true, fingerprint: preview.fingerprint });
  await f.run('approve-flight-invoice-edit', { confirm: true });
  assertEquals(f.invoice.LineItems.map((line: any) => line.LineItemID), [id(310), id(311), id(210)]);
  assertEquals(f.invoice.LineItems[2].Tracking, [{ Name: 'Aircraft', Option: 'VH-BIU' }]);
  assertEquals(f.invoice.AmountDue, 259);
});
