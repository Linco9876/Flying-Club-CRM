import { queueBalanceChecks } from './savedXeroBalances.ts';
import { groundInvoiceDueCents, groundInvoicePaymentStatus, verifyGroundSessionInvoice } from './groundSessionInvoice.ts';
import { verifyManualFlightInvoice, validFlightUuid, xeroFlightInvoiceDay } from './manualFlightInvoiceQuote.ts';
import {
  indexXeroInvoiceBatch, projectManualFlightInvoiceStatuses, readManualFlightInvoiceStatusRows,
} from './manualFlightStatusSync.ts';
import { verifySharedFlightInvoice } from './sharedFlightBilling.ts';
import { invoiceWebhookTargets } from './xeroInvoiceWebhookEvents.ts';

const hour = 60 * 60_000;
const groundStatusIssue = 'The linked ground invoice needs verification in Xero';
type QueryResult = { data: any; error: unknown };

function rows({ data, error }: QueryResult) {
  if (error) throw error;
  return data ?? [];
}

async function readLinkedStatusRows(
  select: () => any, invoiceIds: string[], checkedAt: string, unpaid: string, openBefore: string, settledBefore: string,
) {
  const [events, periodic] = await Promise.all([
    invoiceIds.length ? select().in('xero_invoice_id', invoiceIds) : { data: [], error: null },
    select().or(`${checkedAt}.is.null,and(${unpaid},${checkedAt}.lt.${openBefore}),${checkedAt}.lt.${settledBefore}`)
      .order(checkedAt, { ascending: true, nullsFirst: true }).order('id').limit(8),
  ]);
  return [...new Map([...rows(events), ...rows(periodic)].map(row => [row.id, row])).values()];
}

export function compareGroundInvoiceStatus(session: any, invoice: any) {
  const approved = session.invoice_approval?.invoice;
  try {
    verifyGroundSessionInvoice(invoice, approved, Number(session.calculated_cost));
    verifyManualFlightInvoice(invoice, approved.Contact.ContactID, session.xero_invoice_id, session.xero_invoice_number);
    if (xeroFlightInvoiceDay(invoice) !== approved.Date) throw new Error('Invoice date changed');
    return { invoiceStatus: invoice.Status as string, paymentStatus: groundInvoicePaymentStatus(invoice) };
  } catch {
    return { issue: groundStatusIssue };
  }
}

const checkedBefore = (now: number, interval: number) => new Date(now - interval).toISOString();

export async function syncXeroInvoiceWebhookStatuses({
  db, tenantId, readInvoices, readPayments, now = Date.now(),
}: {
  db: any;
  tenantId: string;
  readInvoices: (ids: string[]) => Promise<unknown>;
  readPayments: (ids: string[]) => Promise<unknown>;
  now?: number;
}) {
  // Select after calling .from(), so these filters apply to the read or update operation.
  const limitEvents = (query: any) => query.eq('tenant_id', tenantId)
    .eq('signature_valid', true).in('event_type', ['INVOICE', 'PAYMENT']);
  const [eventResult, activityResult] = await Promise.all([
    limitEvents(db.from('xero_webhook_events').select('id,event_type,payload'))
      .eq('status', 'pending').order('received_at').order('id').limit(25),
    limitEvents(db.from('xero_webhook_events').select('id')).gte('received_at', checkedBefore(now, 24 * hour)).limit(1),
  ]);
  const events = rows(eventResult);
  const webhookSeen = rows(activityResult).length > 0;
  const paymentIds = [...new Set<string>(events.filter((event: any) => event.event_type === 'PAYMENT')
    .map((event: any) => event.payload?.resourceId).filter(validFlightUuid))];
  const targets = invoiceWebhookTargets(events, paymentIds.length ? await readPayments(paymentIds) : []);
  const invoiceIds = [...new Set(targets.map(target => target.invoiceId).filter((id): id is string => id !== null))];

  // Until Xero delivers an event, preserve the existing frequent pending flight check.
  // When the webhook is active, refresh the affected invoices promptly and reconcile the rest periodically.
  const openBefore = checkedBefore(now, 4 * hour);
  const settledBefore = checkedBefore(now, 24 * hour);
  const leaseExpired = checkedBefore(now, 10 * 60_000);
  const availableReview = `operation_token.is.null,operation_started_at.lt.${leaseExpired}`;
  const [flights, ground, shares] = await Promise.all([
    readManualFlightInvoiceStatusRows(db, tenantId, availableReview, invoiceIds,
      webhookSeen ? openBefore : checkedBefore(now, 9 * 60_000), settledBefore),
    readLinkedStatusRows(() => db.from('ground_session_logs')
      .select('id,invoice_approval,calculated_cost,payment_status,xero_invoice_id,xero_invoice_number,xero_sync_status,xero_sync_error,xero_last_synced_at,updated_at')
      .eq('xero_tenant_id', tenantId).eq('xero_origin_verified', true)
      .or(`xero_sync_status.eq.synced,and(xero_sync_status.eq.needs_review,xero_sync_error.eq.${groundStatusIssue})`)
      .not('xero_invoice_id', 'is', null).not('invoice_approval', 'is', null),
      invoiceIds, 'xero_last_synced_at', 'payment_status.neq.paid', openBefore, settledBefore),
    readLinkedStatusRows(() => db.from('flight_charge_shares')
      .select('id,xero_contact_id,amount_cents,amount_due_cents,xero_invoice_id,xero_invoice_number,xero_invoice_status,xero_status_checked_at')
      .eq('xero_tenant_id', tenantId).eq('credit_review_required', false).or(availableReview)
      .not('xero_invoice_id', 'is', null).not('xero_contact_id', 'is', null),
      invoiceIds, 'xero_status_checked_at', 'amount_due_cents.gt.0', openBefore, settledBefore),
  ]);
  // Sales invoices made in Xero or for memberships also change a pilot's net balance.
  // Include those receipts in the same batch without creating any local flight records.
  const linkedIds = [...flights, ...ground, ...shares].map(row => row.xero_invoice_id);
  const requested = [...new Set<string>([...linkedIds, ...invoiceIds])];
  const invoices = requested.length ? indexXeroInvoiceBatch(requested, await readInvoices(requested)) : new Map();
  const state = await projectManualFlightInvoiceStatuses(db, tenantId, flights, invoices, availableReview);
  const checkedAt = new Date(now).toISOString();

  for (const session of ground) {
    const fresh = compareGroundInvoiceStatus(session, invoices.get(session.xero_invoice_id));
    const changes = 'issue' in fresh
      ? { xero_sync_status: 'needs_review', xero_sync_error: fresh.issue }
      : { xero_invoice_status: fresh.invoiceStatus, payment_status: fresh.paymentStatus,
        xero_amount_due_cents: groundInvoiceDueCents(invoices.get(session.xero_invoice_id)),
        ...(session.xero_sync_status === 'needs_review' && { xero_sync_status: 'synced', xero_sync_error: null }) };
    const current = db.from('ground_session_logs').update({ ...changes, xero_last_synced_at: checkedAt })
      .eq('id', session.id).eq('xero_invoice_id', session.xero_invoice_id).eq('xero_sync_status', session.xero_sync_status)
      .eq('updated_at', session.updated_at);
    const sameReview = session.xero_sync_error === null ? current.is('xero_sync_error', null)
      : current.eq('xero_sync_error', session.xero_sync_error);
    const changed = rows(await (session.xero_last_synced_at
      ? sameReview.eq('xero_last_synced_at', session.xero_last_synced_at)
      : sameReview.is('xero_last_synced_at', null)).select('id'));
    if ('issue' in fresh) state.needsReview += changed.length;
    else if (fresh.paymentStatus !== session.payment_status) state.refreshed += changed.length;
  }

  for (const share of shares) {
    const invoice = invoices.get(share.xero_invoice_id);
    let changes: { xero_invoice_status: string; amount_due_cents?: number };
    try {
      const dueCents = verifySharedFlightInvoice(invoice, {
        invoiceId: share.xero_invoice_id, contactId: share.xero_contact_id,
        number: share.xero_invoice_number, totalCents: Number(share.amount_cents),
      });
      changes = { xero_invoice_status: invoice.Status, amount_due_cents: dueCents };
    } catch {
      // The dashboard treats an unverified status as needing attention without discarding the last known balance.
      changes = { xero_invoice_status: 'NEEDS_REVIEW' };
    }
    const query = db.from('flight_charge_shares').update({ ...changes, xero_status_checked_at: checkedAt })
      .eq('id', share.id).eq('xero_invoice_id', share.xero_invoice_id).eq('credit_review_required', false)
      .or(availableReview);
    const sameBalance = share.amount_due_cents === null ? query.is('amount_due_cents', null)
      : query.eq('amount_due_cents', share.amount_due_cents);
    const sameStatus = share.xero_invoice_status === null ? sameBalance.is('xero_invoice_status', null)
      : sameBalance.eq('xero_invoice_status', share.xero_invoice_status);
    const changed = rows(await (share.xero_status_checked_at ? sameStatus.eq('xero_status_checked_at', share.xero_status_checked_at)
      : sameStatus.is('xero_status_checked_at', null)).select('id'));
    if (changes.xero_invoice_status === 'NEEDS_REVIEW') state.needsReview += changed.length;
    else if (changes.xero_invoice_status !== share.xero_invoice_status || changes.amount_due_cents !== share.amount_due_cents) {
      state.refreshed += changed.length;
    }
  }

  if (targets.length) {
    // Reuse confirmed invoice contacts. Never derive a balance by applying webhook deltas.
    const refreshes = targets.flatMap(target => {
      const invoice = target.invoiceId && invoices.get(target.invoiceId);
      const contactId = invoice?.Contact?.ContactID;
      return invoice?.Type === 'ACCREC' && validFlightUuid(contactId) ? [contactId] : [];
    });
    await queueBalanceChecks(db, tenantId, refreshes);
    rows(await db.from('xero_webhook_events').update({ status: 'processed', processed_at: checkedAt })
      .eq('tenant_id', tenantId).eq('status', 'pending').in('id', targets.map(target => target.id)));
  }
  return { ...state, processed: state.processed + ground.length + shares.length, webhookEvents: targets.length };
}
