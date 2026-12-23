import { validFlightUuid } from './manualFlightInvoiceQuote.ts';

function uuid(value: unknown): string | null {
  return validFlightUuid(value) ? String(value).toLowerCase() : null;
}

export function readInvoiceWebhookEvent(event: any, receivedAt: string) {
  const tenantId = uuid(event?.tenantId);
  const resourceId = uuid(event?.resourceId);
  const category = event?.eventCategory === 'CREDIT_NOTE' ? 'CREDITNOTE' : event?.eventCategory;
  const credit = ['OVERPAYMENT', 'PREPAYMENT', 'CREDITNOTE'].includes(category);
  const contactId = credit ? uuid(event?.data?.Contact?.ContactID ?? event?.data?.ContactID ?? event?.data?.contactId) : null;
  const type = event?.eventType;
  const utc = event?.eventDateUtc;
  const timestamp = typeof utc === 'string'
    ? Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(utc) ? utc : `${utc}Z`)
    : NaN;
  if (!tenantId || !resourceId || !Number.isFinite(timestamp) || event?.tenantType !== 'ORGANISATION' ||
      (!credit && !['INVOICE', 'PAYMENT'].includes(category)) || !['CREATE', 'UPDATE'].includes(type)) return null;
  if (credit && ['ACCPAYCREDIT', 'SPEND-OVERPAYMENT', 'SPEND-PREPAYMENT'].includes(event.data?.Type)) return null;
  const paymentType = event.data?.PaymentType;
  if (category === 'PAYMENT' && paymentType && paymentType !== 'ACCRECPAYMENT') return null;
  return {
    tenant_id: tenantId,
    // Xero supplies a resource and event time rather than a per-event ID.
    event_id: [category, resourceId, type, new Date(timestamp).toISOString()].join(':'),
    event_type: category as 'INVOICE' | 'PAYMENT' | 'OVERPAYMENT' | 'PREPAYMENT' | 'CREDITNOTE',
    signature_valid: true,
    payload: { resourceId, ...(contactId && { contactId }) },
    received_at: receivedAt,
    status: 'pending' as const,
  };
}

export function invoiceWebhookTargets(
  receipts: { id: string; event_type: 'INVOICE' | 'PAYMENT'; payload: { resourceId?: string } }[],
  payments: unknown,
) {
  const paymentIds = new Set(receipts.filter(row => row.event_type === 'PAYMENT').map(row => uuid(row.payload?.resourceId)));
  if (!Array.isArray(payments)) throw new Error('Xero did not confirm the payment status list.');
  const invoiceByPayment = new Map<string, string | null>();
  for (const payment of payments) {
    const paymentId = uuid(payment?.PaymentID);
    if (!paymentId || !paymentIds.has(paymentId) || invoiceByPayment.has(paymentId)) {
      throw new Error('Xero returned unexpected rows in the payment status list.');
    }
    invoiceByPayment.set(paymentId, uuid(payment?.Invoice?.InvoiceID));
  }
  return receipts.map(receipt => {
    const resourceId = uuid(receipt.payload?.resourceId);
    return {
      id: receipt.id,
      // An unavailable/deleted payment can still be caught by the invoice event or periodic reconcile.
      invoiceId: receipt.event_type === 'INVOICE' ? resourceId : invoiceByPayment.get(resourceId ?? '') ?? null,
    };
  });
}
