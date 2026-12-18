import { flightMoneyCents, validFlightUuid } from './manualFlightInvoiceQuote.ts';

type CorrectionInvoice = {
  invoiceId: string;
  total: number;
  currency: string;
  status: string;
};

export function memberFlightInvoiceCorrection(
  invoice: CorrectionInvoice,
  review: { xero_invoice_id: string; quote: any },
  tenantId: string,
  contactId: string,
) {
  const quote = review.quote;
  const originalCents = flightMoneyCents(invoice.total);
  if (review.xero_invoice_id !== invoice.invoiceId || invoice.currency !== 'AUD' ||
      !['AUTHORISED', 'PAID'].includes(invoice.status) || quote?.tenantId !== tenantId ||
      quote.contactId !== contactId || quote.rootInvoiceTotalCents !== originalCents ||
      !Array.isArray(quote.adjustments) || quote.adjustments.length === 0) return undefined;

  const documents = new Set<string>();
  let differenceCents = 0;
  for (const adjustment of quote.adjustments) {
    const signedAmount = adjustment?.signedAmountCents;
    if (!validFlightUuid(adjustment?.id) || documents.has(adjustment.id) || !Number.isSafeInteger(signedAmount) ||
        !((adjustment.kind === 'credit_note' && signedAmount < 0) ||
          (adjustment.kind === 'additional_invoice' && signedAmount > 0))) return undefined;
    documents.add(adjustment.id);
    differenceCents += signedAmount;
  }

  const adjustedCents = originalCents + differenceCents;
  if (!differenceCents || !Number.isSafeInteger(adjustedCents) ||
      adjustedCents <= 0 || adjustedCents !== quote.totalCents) return undefined;

  const reviewedRate = (cents: unknown) =>
    typeof cents === 'number' && Number.isSafeInteger(cents) && cents >= 0 ? cents / 100 : undefined;
  return {
    total: adjustedCents / 100,
    adjustment: differenceCents / 100,
    soloRate: reviewedRate(quote.reviewedHourlyRates?.soloCents),
    dualRate: reviewedRate(quote.reviewedHourlyRates?.dualCents),
  };
}
