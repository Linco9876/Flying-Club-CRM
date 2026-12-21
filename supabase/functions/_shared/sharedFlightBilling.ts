import { flightInvoiceAmounts } from './xeroFlightInvoiceAmounts.ts';

export function hasSharedFlightBillingScope(scope: unknown): boolean {
  if (typeof scope !== 'string') return false;
  const scopes = scope.split(/\s+/);
  return scopes.includes('accounting.transactions') ||
    (scopes.includes('accounting.invoices') && scopes.includes('accounting.payments'));
}

export function sharedFlightInvoiceLines({
  totalCents, shareCents, payerOrder, flightHours, levyAmount, levySnapshot,
}: {
  totalCents: number;
  shareCents: number;
  payerOrder: 1 | 2;
  flightHours: number;
  levyAmount: number;
  levySnapshot: unknown;
}) {
  if (!Number.isSafeInteger(totalCents) || !Number.isSafeInteger(shareCents) ||
    shareCents <= 0 || shareCents >= totalCents || ![1, 2].includes(payerOrder)) {
    throw new Error('The saved payer share needs review before invoicing.');
  }
  const full = flightInvoiceAmounts({
    cost: totalCents / 100, quantity: 1, flightHours, levyAmount, levySnapshot, splitGross: null,
  });
  const fullLines = [{ ...full.hire, name: null }, ...full.levies];
  const primaryCents = payerOrder === 1 ? shareCents : totalCents - shareCents;
  let cumulativeFull = 0;
  let allocatedPrimary = 0;

  return fullLines.flatMap(line => {
    const componentCents = Math.round(line.quantity * line.unitAmount * 100);
    cumulativeFull += componentCents;
    const nextPrimary = Math.round(primaryCents * (cumulativeFull / totalCents));
    const primaryLine = nextPrimary - allocatedPrimary;
    allocatedPrimary = nextPrimary;
    const cents = payerOrder === 1 ? primaryLine : componentCents - primaryLine;
    return cents > 0 ? [{ name: line.name, amount: cents / 100 }] : [];
  });
}

export function verifySharedFlightInvoice(
  invoice: any,
  expected: { number?: string; contactId: string; totalCents: number; invoiceId?: string | null },
) {
  const dueValue = invoice?.AmountDue;
  const totalValue = invoice?.Total;
  const dueCents = Math.round(Number(dueValue) * 100);
  const totalCents = Math.round(Number(totalValue) * 100);
  if (!invoice?.InvoiceID || (expected.invoiceId && expected.invoiceId !== invoice.InvoiceID) ||
    invoice.HasValidationErrors || invoice.Type !== 'ACCREC' || invoice.CurrencyCode !== 'AUD' ||
    !String(invoice.InvoiceNumber ?? '').trim() || (expected.number && invoice.InvoiceNumber !== expected.number) ||
    invoice.Contact?.ContactID !== expected.contactId ||
    totalValue == null || totalCents !== expected.totalCents || dueValue == null ||
    !Number.isSafeInteger(dueCents) || dueCents < 0 || dueCents > totalCents ||
    (!['AUTHORISED', 'PAID'].includes(invoice.Status) || (invoice.Status === 'PAID' && dueCents !== 0))) {
    throw new Error('The linked Xero invoice needs review. Check its contact, amount and status in Xero.');
  }
  return dueCents;
}
