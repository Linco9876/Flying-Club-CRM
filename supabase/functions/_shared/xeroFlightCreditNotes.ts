import { remainingCustomerCredit } from './memberBalanceAmounts.ts';
import { cleanFlightText as clean, validFlightUuid } from './manualFlightInvoiceQuote.ts';
import { readXeroPages } from './xeroPagedRead.ts';

type XeroCreditNote = {
  Contact?: { ContactID?: string };
  Type?: string;
  Status?: string;
  CreditNoteID?: string;
  CurrencyCode?: string;
  HasValidationErrors?: boolean;
  RemainingCredit?: number;
};

export async function readXeroFlightCreditNotes(request: (path: string) => Promise<{ CreditNotes?: unknown }>, contactId: string) {
  if (!validFlightUuid(contactId)) throw new Error('Verify the Xero contact before reading credit notes.');
  const where = encodeURIComponent(`Contact.ContactID==Guid("${contactId}")`);
  const rows = await readXeroPages<XeroCreditNote>(async page => {
    const result = await request(`CreditNotes?where=${where}&page=${page}&pageSize=100`);
    if (!Array.isArray(result?.CreditNotes)) throw new Error('Could not verify the Xero credit notes.');
    return result.CreditNotes;
  });
  const credits = new Map<string, { id: string; kind: 'credit_note'; amount: number }>();
  for (const row of rows) {
    if (row?.Contact?.ContactID !== contactId || row.Type !== 'ACCRECCREDIT' || row.Status !== 'AUTHORISED') continue;
    const amount = remainingCustomerCredit(row, contactId);
    if (amount <= 0) continue;
    const id = clean(row.CreditNoteID);
    if (!validFlightUuid(id) || row.CurrencyCode !== 'AUD' || row.HasValidationErrors || credits.has(id)) {
      throw new Error('Xero returned a credit note that could not be verified.');
    }
    credits.set(id, { id, kind: 'credit_note', amount });
  }
  return [...credits.values()];
}
