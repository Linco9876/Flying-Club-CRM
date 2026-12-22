import { issuedCustomerCreditKind, remainingCustomerCredit, type CustomerCreditKind } from './memberBalanceAmounts.ts';
import { flightMoneyCents, xeroFlightInvoiceDay } from './manualFlightInvoiceQuote.ts';

const creditIdField = {
  overpayment: 'OverpaymentID',
  prepayment: 'PrepaymentID',
  credit_note: 'CreditNoteID',
} satisfies Record<CustomerCreditKind, string>;

export function memberCreditHistory(items: any[], contactId: string, invoices: { invoiceId: string; invoiceNumber: string }[]) {
  const invoiceNumbers = new Map(invoices.map(invoice => [invoice.invoiceId, invoice.invoiceNumber]));
  const seen = new Set<string>();
  const history = [];

  for (const item of items) {
    const kind = issuedCustomerCreditKind(item, contactId);
    if (!kind) continue;
    const id = String(item[creditIdField[kind]] ?? '').trim();
    const currency = String(item.CurrencyCode || 'AUD').trim().toUpperCase();
    const totalCents = flightMoneyCents(item.Total);
    if (!/^[A-Z]{3}$/.test(currency) || !id || seen.has(id) || !Number.isSafeInteger(totalCents) || totalCents <= 0) continue;
    seen.add(id);

    const sourceAllocations: any[] = Array.isArray(item.Allocations) ? item.Allocations : [];
    const allocations = sourceAllocations.flatMap((allocation, index) => {
      const amountCents = flightMoneyCents(allocation?.Amount);
      if (allocation?.IsDeleted || !Number.isSafeInteger(amountCents) || amountCents <= 0) return [];
      return [{
        id: String(allocation.AllocationID || index),
        date: xeroFlightInvoiceDay(allocation),
        amount: amountCents / 100,
        invoiceNumber: invoiceNumbers.get(allocation.Invoice?.InvoiceID) || '',
      }];
    }).sort((left, right) => right.date.localeCompare(left.date));

    history.push({
      id, kind,
      date: xeroFlightInvoiceDay(item),
      total: totalCents / 100,
      remaining: remainingCustomerCredit(item, contactId),
      currency,
      allocations,
    });
  }

  return history.sort((left, right) => right.date.localeCompare(left.date) || left.id.localeCompare(right.id));
}
