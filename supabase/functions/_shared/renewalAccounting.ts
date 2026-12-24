import { audit, available, cents, check, dueReference, releaseReady } from './renewalPolicy.ts';
import { manualMembershipCreditAction } from './manualMembershipCreditAction.ts';
import { queueBalanceChecks, readOpenBalances, saveBalances } from './savedXeroBalances.ts';
import { membershipLocalDate } from './membershipRenewal.ts';

export function validRenewalInvoice(invoice: any, contact: string, total: number, reference: string) {
  return invoice?.InvoiceID && invoice.Type === 'ACCREC' && invoice.Contact?.ContactID === contact &&
    invoice.Reference === reference && invoice.CurrencyCode === 'AUD' &&
    ['AUTHORISED', 'PAID'].includes(invoice.Status) &&
    cents(invoice.Total) === total && Number.isFinite(invoice.AmountDue) && invoice.AmountDue >= 0 &&
    cents(invoice.AmountDue) <= total && !invoice.HasValidationErrors;
}
export async function renewalAccounting(db: any, body: any, api: any) {
  if (!releaseReady()) throw new Error('Renewal checkout is paused.');
  return await settleRenewal(db, body, api);
}
// Called from the worker-only, rollout-gated entry point above.
export async function settleRenewal(db: any, body: any, api: any) {
  const { tenantId, request, getPeriod, getMember, syncInvoice } = api;
  const member = check<any>(
    await db.from('users').select('xero_tenant_id,xero_contact_id').eq('id', body.member).single(),
  );
  const contact = member.xero_contact_id;
  if (!contact || member.xero_tenant_id !== tenantId) throw new Error('Contact needs review.');
  const live = async () => {
    const rows = await readOpenBalances(
      (path: string) => request({ path }),
      tenantId,
      new Set([contact]),
      new Date().toISOString(),
    );
    if (rows.length !== 1) throw new Error('Unverified balance.');
    await saveBalances(db, rows);
    return available(rows[0]);
  };
  if (body.task === 'balance') return { available: await live() };
  const o = check<any>(
    await db.from('renewal_orders').select('*').eq('id', body.order).eq('member_id', body.member).single(),
  );
  const { period: p, membership: m } = await getPeriod(o.period_id);
  const total = o.fee + o.gift, ref = dueReference(p.id);
  if (
    m.user_id !== body.member || !p.payment_first || m.membership_class_id !== o.class_id ||
    cents(p.membership_fee_amount) !== o.fee
  ) throw new Error('Unexpected period or fee.');
  const read = async (id: string) => {
    const invoice = await api.invoice(id);
    if (!validRenewalInvoice(invoice, contact, total, ref) || invoice.InvoiceID !== id) {
      throw new Error('Invoice mismatch.');
    }
    return invoice;
  };
  if (body.task === 'refresh' && o.state === 'transfer' && p.xero_invoice_id) {
    const invoice = await read(p.xero_invoice_id);
    await syncInvoice(p.id, invoice);
    return { paid: invoice.AmountDue === 0 };
  }
  if (
    body.task !== 'post' || o.state !== 'received' || m.legal_status !== 'current' ||
    !['invoice_required', 'overdue'].includes(p.fee_disposition) ||
    p.xero_invoice_id || (['card', 'becs'].includes(o.method) && (!o.intent_id || !o.received_at))
  ) throw new Error('Payment status must be reviewed.');
  const claim = check(
    await db.from('renewal_orders').update({ state: 'posting', updated_at: new Date().toISOString() }).eq(
      'id',
      o.id,
    ).eq('state', 'received').select('id').maybeSingle(),
  );
  if (!claim) throw new Error('Already processing.');
  try {
    const exits = check(await db.from('renewal_exits').select('id').eq('membership_id', m.id).limit(1));
    if (exits.length) throw new Error('Cancelled during payment.');
    if (o.credit && (await live() ?? -1) < o.credit) throw new Error('Funds changed.');
    check(
      await db.from('membership_financial_periods').update({
        scholarship_contribution_amount: o.gift / 100,
        amount_due: total / 100,
      })
        .eq('id', p.id).eq('membership_fee_amount', o.fee / 100).is('xero_invoice_id', null).select('id')
        .single(),
    );
    const linked = await api.create(p.id, o.id);
    let invoice = await read(linked.invoiceId);
    if (cents(invoice.AmountDue) !== total) throw new Error('Existing settlement needs review.');
    if (o.credit) {
      await manualMembershipCreditAction({
        db,
        body: {
          action: 'apply-membership-credit',
          periodId: p.id,
          requestId: o.id,
          confirm: true,
          invoiceId: invoice.InvoiceID,
          expectedDue: total / 100,
          amount: o.credit / 100,
        },
        actorId: o.actor_id,
        tenantId,
        request,
        getPeriod,
        getMember,
        syncInvoice,
        today: membershipLocalDate(),
      });
      await queueBalanceChecks(db, tenantId, [contact]);
      invoice = await read(linked.invoiceId);
    }
    if (cents(invoice.AmountDue) !== total - o.credit) throw new Error('Allocation mismatch.');
    if (o.method === 'card' || o.method === 'becs') {
      const payment = await api.record(linked.invoiceId, (total - o.credit) / 100, ref, o.intent_id);
      check(await db.from('renewal_orders').update({ xero_payment_id: payment }).eq('id', o.id));
      invoice = await read(linked.invoiceId);
    }
    if (o.method !== 'bank' && invoice.AmountDue !== 0) throw new Error('Payment needs verification.');
    await syncInvoice(p.id, invoice);
    const state = invoice.AmountDue === 0 ? 'paid' : 'transfer';
    check(
      await db.from('renewal_orders').update({ state, updated_at: new Date().toISOString() }).eq('id', o.id).eq(
        'state',
        'posting',
      ).select('id').single(),
    );
    await audit(db, m.id, o.actor_id, 'renewal_' + state, p.id);
    return { state };
  } catch (err) {
    await db.from('renewal_orders').update({
      state: 'review',
      problem: 'Check Xero and the payment history before proceeding.',
    }).eq('id', o.id).eq('state', 'posting');
    throw err;
  }
}
