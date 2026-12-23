const text = (value: unknown) => String(value ?? '').trim().toUpperCase();
const round = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
export type CustomerCreditKind = 'overpayment' | 'prepayment' | 'credit_note';

export function openMemberCreditPage(collection: 'Overpayments' | 'Prepayments' | 'CreditNotes' | 'Invoices', page: number, size = 100, contacts?: Set<string>) {
 const filter = contacts && [...contacts].map(id => 'Contact.ContactID==Guid("' + id + '")').join('||');
 const where = 'Status=="AUTHORISED"' + (filter ? '&&(' + filter + ')' : '');
 const query = new URLSearchParams({ where, page: String(page), pageSize: String(size) });
 return `${collection}?${query}`;
}

export function issuedCustomerCreditKind(item: any, contactId: string): CustomerCreditKind | null {
 if (!contactId || (item?.Contact?.ContactID || item?.ContactID) !== contactId) return null;
 if (!['AUTHORISED','PAID'].includes(text(item.Status))) return null;
 switch (text(item.Type)) {
  case 'RECEIVE-OVERPAYMENT':
  case 'AROVERPAYMENT': return 'overpayment';
  case 'RECEIVE-PREPAYMENT':
  case 'ARPREPAYMENT': return 'prepayment';
  case 'ACCRECCREDIT': return 'credit_note';
  default: return null;
 }
}

export function remainingCustomerCredit(item: any, contactId: string): number {
 if (!issuedCustomerCreditKind(item, contactId)) return 0;
 const raw=item.RemainingCredit ?? item.RemainingCreditAmount ?? item.RemainingAmount;
 if(raw===null || raw===undefined || raw==='' || !Number.isFinite(Number(raw))) throw new Error('Xero returned an incomplete remaining credit amount.');
 const amount=Math.max(0,Number(raw));
 if(amount>0 && item.CurrencyCode && text(item.CurrencyCode)!=='AUD') throw new Error('This account has non-AUD credit. Ask the club to review its currency before displaying an AUD balance.');
 return round(amount);
}

export function customerCreditsByContact(documents: any[], contactIds: Set<string>) {
 const totals = new Map<string, number | null>();
 for (const item of documents) {
  const contactId = item?.Contact?.ContactID || item?.ContactID;
  if (!contactIds.has(contactId) || totals.get(contactId) === null) continue;
  try {
   const amount = remainingCustomerCredit(item, contactId);
   totals.set(contactId, round((totals.get(contactId) ?? 0) + amount));
  } catch {
   // An incomplete amount or another currency affects only this contact.
   totals.set(contactId, null);
  }
 }
 return totals;
}

export function outstandingSalesInvoiceTotal(invoices: Array<{status?: string;amountDue?:number;currency?:string}>) {
 return round(invoices.reduce((sum,i)=>{
  if(text(i.status)!=='AUTHORISED')return sum;
  if(typeof i.amountDue!=='number'||!Number.isFinite(i.amountDue))throw new Error('Xero returned an incomplete invoice amount due.');
  if(i.amountDue>0 && i.currency && text(i.currency)!=='AUD')throw new Error('This account has non-AUD invoices. Ask the club to review its currency before displaying an AUD balance.');
  return sum+Math.max(0,i.amountDue);
 },0));
}
