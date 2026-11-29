const text = (value: unknown) => String(value ?? '').trim().toUpperCase();
const round = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
export function remainingCustomerCredit(item: any, contactId: string): number {
 if ((item?.Contact?.ContactID || item?.ContactID) !== contactId) return 0;
 if (!['RECEIVE-OVERPAYMENT','RECEIVE-PREPAYMENT','AROVERPAYMENT','ARPREPAYMENT','ACCRECCREDIT'].includes(text(item.Type))) return 0;
 if (!['AUTHORISED','PAID'].includes(text(item.Status))) return 0;
 const raw=item.RemainingCredit ?? item.RemainingCreditAmount ?? item.RemainingAmount;
 if(raw===null || raw===undefined || raw==='' || !Number.isFinite(Number(raw))) throw new Error('Xero returned an incomplete remaining credit amount.');
 const amount=Math.max(0,Number(raw));
 if(amount>0 && item.CurrencyCode && text(item.CurrencyCode)!=='AUD') throw new Error('This account has non-AUD credit. Ask the club to review its currency before displaying an AUD balance.');
 return round(amount);
}
export function outstandingSalesInvoiceTotal(invoices: Array<{status?: string;amountDue?:number;currency?:string}>) {
 return round(invoices.reduce((sum,i)=>{
  if(text(i.status)!=='AUTHORISED')return sum;
  if(typeof i.amountDue!=='number'||!Number.isFinite(i.amountDue))throw new Error('Xero returned an incomplete invoice amount due.');
  if(i.amountDue>0 && i.currency && text(i.currency)!=='AUD')throw new Error('This account has non-AUD invoices. Ask the club to review its currency before displaying an AUD balance.');
  return sum+Math.max(0,i.amountDue);
 },0));
}
