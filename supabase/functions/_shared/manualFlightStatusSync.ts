import { ManualFlightReviewError, verifyManualFlightInvoice, xeroFlightInvoiceDay } from './manualFlightInvoiceQuote.ts';
import { verifyVisitorInvoiceReference } from './visitorFlightInvoice.ts';

export function indexXeroInvoiceBatch(ids: string[], invoices: unknown) {
  if (!Array.isArray(invoices)) throw new ManualFlightReviewError('Xero did not confirm the invoice status list.');
  const requested = new Set(ids);
  const byId = new Map();
  for (const invoice of invoices) {
    if (!requested.has(invoice?.InvoiceID) || byId.has(invoice.InvoiceID)) {
      throw new ManualFlightReviewError('Xero returned unexpected invoices in the status check.');
    }
    byId.set(invoice.InvoiceID, invoice);
  }
  return byId;
}

export function compareFlightInvoiceStatus(review: any, invoice: any) {
  const quote = review.quote;
  if (invoice?.InvoiceID !== review.xero_invoice_id ||
      invoice.Contact?.ContactID !== quote.contactId || invoice.InvoiceNumber !== review.xero_invoice_number) {
    return { issue: 'Verify the linked Xero invoice and payer.' };
  }
  if (['VOIDED', 'DELETED'].includes(invoice.Status)) {
    return { issue: 'The linked invoice was voided or deleted in Xero. Review the replacement.' };
  }
  try {
    verifyVisitorInvoiceReference(invoice, quote);
    const verified = verifyManualFlightInvoice(invoice, quote.contactId, review.xero_invoice_id, review.xero_invoice_number, true);
    if (verified.totalCents !== (quote.rootInvoiceTotalCents ?? quote.totalCents) ||
        xeroFlightInvoiceDay(invoice) !== quote.flightDate) {
      return { issue: 'The linked invoice date or total changed in Xero. Review the correction.' };
    }
    return { status: invoice.Status as string, dueCents: verified.dueCents };
  } catch (error) {
    if (error instanceof ManualFlightReviewError) return { issue: error.message };
    throw error;
  }
}

export async function readManualFlightInvoiceStatusRows(
  db: any, tenantId: string, availableReview: string, invoiceIds: string[], openBefore: string, settledBefore: string,
) {
  const query = () => db.from('manual_flight_invoice_reviews')
    .select('flight_log_id,quote,xero_invoice_id,xero_invoice_number,xero_invoice_status,xero_amount_due_cents,updated_at')
    .eq('status', 'invoiced').eq('credit_review_required', false).or(availableReview)
    .eq('quote->>tenantId', tenantId).not('xero_invoice_id', 'is', null)
    .or('quote->>adjustments.is.null,quote->>adjustments.eq.[]');
  const [events, periodic] = await Promise.all([
    invoiceIds.length ? query().in('xero_invoice_id', invoiceIds) : { data: [], error: null },
    query()
      .or(`xero_status_checked_at.is.null,and(xero_amount_due_cents.gt.0,xero_status_checked_at.lt.${openBefore}),xero_status_checked_at.lt.${settledBefore}`)
      .order('xero_status_checked_at', { ascending: true, nullsFirst: true }).order('flight_log_id').limit(8),
  ]);
  if (events.error) throw events.error;
  if (periodic.error) throw periodic.error;
  return [...new Map([...events.data, ...periodic.data].map((row: any) => [row.flight_log_id, row])).values()];
}

export async function projectManualFlightInvoiceStatuses(
  db: any, tenantId: string, reviews: any[], byId: ReadonlyMap<string, any>, availableReview: string,
) {
  let refreshed = 0;
  let needsReview = 0;
  for (const review of reviews) {
    const invoice = byId.get(review.xero_invoice_id);
    const checkedAt = new Date().toISOString();
    const result = compareFlightInvoiceStatus(review, invoice);
    const updateCurrent = (values: Record<string, unknown>) => db.from('manual_flight_invoice_reviews').update(values)
      .eq('flight_log_id', review.flight_log_id).eq('updated_at', review.updated_at).or(availableReview);
    if ('issue' in result) {
      const { data: held, error: holdError } = await updateCurrent({
        status: 'correction_required', last_error: result.issue,
        updated_at: checkedAt, xero_status_checked_at: checkedAt,
      }).select('flight_log_id').maybeSingle();
      if (holdError) throw holdError;
      if (held) needsReview += 1;
      continue;
    }
    if (result.status === review.xero_invoice_status && result.dueCents === review.xero_amount_due_cents) {
      const { error: checkedError } = await updateCurrent({ xero_status_checked_at: checkedAt });
      if (checkedError) throw checkedError;
      continue;
    }
    const token = crypto.randomUUID();
    const { data: claimed, error: claimError } = await updateCurrent({
      operation_token: token, operation_started_at: checkedAt,
    }).select('flight_log_id').maybeSingle();
    if (claimError) throw claimError;
    if (!claimed) continue;
    let releaseError: unknown;
    try {
      const { error: projectionError } = await db.rpc('project_manual_flight_invoice', {
        p_flight_id: review.flight_log_id, p_token: token,
        p_invoice_id: review.xero_invoice_id, p_number: review.xero_invoice_number,
        p_invoice_status: result.status, p_due_cents: result.dueCents, p_status: 'invoiced',
        p_quote: review.quote, p_tenant_id: tenantId,
      });
      if (projectionError) throw projectionError;
      refreshed += 1;
    } finally {
      const released = await db.from('manual_flight_invoice_reviews')
        .update({ operation_token: null, operation_started_at: null, xero_status_checked_at: checkedAt })
        .eq('flight_log_id', review.flight_log_id).eq('operation_token', token);
      releaseError = released.error;
    }
    if (releaseError) throw releaseError;
  }
  return { processed: reviews.length, refreshed, needsReview };
}
