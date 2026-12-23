const cents = (value: unknown) => value == null || value === '' ? NaN : Math.round(Number(value) * 100);

export const groundSessionInvoiceAmounts = (cost: number, hours: number, fixed: boolean, hourlyRate?: number) => {
  if (!Number.isFinite(cost) || cost <= 0) throw new Error('This ground session has no billable amount.');
  if (!Number.isFinite(hours) || hours <= 0) throw new Error('Ground session duration must be positive.');
  const quantity = fixed ? 1 : hours;
  const unitAmount = fixed ? cost : Number(hourlyRate);
  if (!Number.isFinite(unitAmount) || unitAmount <= 0 || Math.round(quantity * cents(unitAmount)) !== cents(cost)) {
    throw new Error('The saved ground-session rate does not match the approved amount.');
  }
  return { quantity, unitAmount };
};

export function groundInvoiceDueCents(invoice: { AmountDue?: number | string | null }) {
  if (invoice.AmountDue == null || String(invoice.AmountDue).trim() === '') return null;
  const due = cents(invoice.AmountDue);
  return Number.isSafeInteger(due) && Number(invoice.AmountDue) >= 0 ? due : null;
}

export const groundInvoicePaymentStatus = (invoice: { Status?: string; AmountDue?: number | string | null }) => {
  const status = String(invoice.Status || "").toUpperCase();
  if (!["PAID", "AUTHORISED"].includes(status)) return "pending";
  return status === 'PAID' || groundInvoiceDueCents(invoice) === 0 ? 'paid' : 'pending';
};

export function groundSessionCreditBlocked(session: {
  credit_requested_by?: string | null;
  xero_sync_status?: string | null;
  xero_payment_id?: string | null;
}) {
  if (session.credit_requested_by && (!session.xero_payment_id || session.xero_sync_status !== 'synced')) return true;
  return Boolean(session.xero_payment_id && !session.xero_payment_id.startsWith('credit-allocation:'));
}

export const firstGroundRelation = <T>(value: T | T[] | null | undefined): T | undefined =>
  (Array.isArray(value) ? value[0] : value) ?? undefined;

/** Check the actual Xero invoice before linking it or spending credit against it. */
export function verifyGroundSessionInvoice(invoice: any, approved: any, amount: number) {
  const actual = invoice?.LineItems?.[0];
  const expected = approved.LineItems[0];
  // Xero can return the catalogue's casing for the same item code.
  const itemCode = (value: unknown) => String(value ?? '').trim().toUpperCase();
  if (!invoice?.InvoiceID || !invoice.InvoiceNumber || invoice.Type !== 'ACCREC' ||
      !['AUTHORISED', 'PAID'].includes(invoice.Status) || invoice.Contact?.ContactID !== approved.Contact.ContactID ||
      invoice.CurrencyCode !== approved.CurrencyCode || invoice.Reference !== approved.Reference ||
      invoice.LineAmountTypes !== approved.LineAmountTypes || cents(invoice.Total) !== cents(amount) ||
      invoice.LineItems?.length !== 1 || actual.AccountCode !== expected.AccountCode ||
      actual.TaxType !== expected.TaxType || itemCode(actual.ItemCode) !== itemCode(expected.ItemCode) ||
      Number(actual.Quantity) !== expected.Quantity || Number(actual.UnitAmount) !== expected.UnitAmount) {
    throw new Error('The Xero invoice does not match the approved ground-session charge.');
  }
}
