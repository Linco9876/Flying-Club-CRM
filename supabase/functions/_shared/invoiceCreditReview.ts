import { ManualFlightReviewError } from './manualFlightInvoiceQuote.ts';

export const creditCents = (amount: number) => Math.round(amount * 100);

export function invoiceCreditBalance(items: { amount: number; kind: string }[]) {
  return items.reduce((balance, item) => {
    if (item.kind === 'credit_note') balance.noteCents += creditCents(item.amount);
    else balance.prepaidCents += creditCents(item.amount);
    return balance;
  }, { prepaidCents: 0, noteCents: 0 });
}

export function reviewedCreditAmount(
  body: { expectedCents?: unknown; amountCents?: unknown; creditNoteCents?: unknown },
  dueCents: number,
  requireFull = false,
) {
  const { expectedCents, amountCents } = body;
  const creditNoteCents = body.creditNoteCents ?? 0;
  if (expectedCents !== dueCents || dueCents <= 0) {
    throw new ManualFlightReviewError('The invoice balance changed. Refresh the Xero balance and review the amount again.');
  }
  if (typeof amountCents !== 'number' || !Number.isSafeInteger(amountCents) || amountCents <= 0 ||
      amountCents > dueCents || (requireFull && amountCents !== dueCents) ||
      typeof creditNoteCents !== 'number' || !Number.isSafeInteger(creditNoteCents) ||
      creditNoteCents < 0 || creditNoteCents > amountCents) {
    throw new ManualFlightReviewError(requireFull
      ? 'The credit amounts must cover the full balance on a Pre-Paid invoice.'
      : 'Enter credit amounts up to the current invoice balance.');
  }
  return { amountCents, creditNoteCents };
}
