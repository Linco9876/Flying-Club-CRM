import { readXeroPages } from './xeroPagedRead.ts';
export class ManualMembershipCreditError extends Error {}

export function creditMoney(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || Math.abs(value * 100 - Math.round(value * 100)) > 0.00001) throw new ManualMembershipCreditError('Xero returned an invalid amount. Review before applying credit.');
  return Math.round(value * 100) / 100;
}
export function validateMembershipCreditInvoice(invoice: any, period: any, contactId: string, tenantId: string) {
  if (!period.xero_origin_verified || period.xero_tenant_id !== tenantId || !contactId || invoice?.InvoiceID !== period.xero_invoice_id || invoice?.Contact?.ContactID !== contactId || invoice.Type !== 'ACCREC' || invoice.CurrencyCode !== 'AUD' || !['AUTHORISED','PAID'].includes(invoice.Status)) throw new ManualMembershipCreditError('The linked membership invoice could not be verified.');
  if (creditMoney(invoice.Total) !== Number(period.amount_due)) throw new ManualMembershipCreditError('The invoice total differs from this membership. Review it before applying credit.');
  return creditMoney(invoice.AmountDue);
}
export function eligibleMembershipCredits(items: any[], contactId: string, kind: 'overpayment' | 'prepayment') {
  return items.filter(i => i.Contact?.ContactID === contactId && i.Status === 'AUTHORISED' && i.Type === (kind === 'overpayment' ? 'RECEIVE-OVERPAYMENT' : 'RECEIVE-PREPAYMENT')).map(i => {
    if (i.CurrencyCode !== 'AUD') throw new ManualMembershipCreditError('Non-AUD prepaid credit needs manual review in Xero.');
    const id = kind === 'overpayment' ? i.OverpaymentID : i.PrepaymentID;
    if (!id) throw new ManualMembershipCreditError('Xero returned credit without an identifier.');
    return { id, kind, amount: creditMoney(i.RemainingCredit) };
  }).filter(i => i.amount > 0);
}
export async function loadMembershipCredits(request: (args: any) => Promise<any>, contactId: string) {
  const groups = await Promise.all(['Overpayments','Prepayments'].map(async collection => {
    const items = await readXeroPages<any>(async page => {
      const result = await request({path:`${collection}?where=${encodeURIComponent(`Contact.ContactID==Guid("${contactId}")`)}&page=${page}&pageSize=100`});
      if (!Array.isArray(result?.[collection])) throw new ManualMembershipCreditError('Could not read all prepaid credit.');
      return result[collection];
    });
    return eligibleMembershipCredits(items, contactId, collection === 'Overpayments' ? 'overpayment' : 'prepayment');
  }));
  const credits = groups.flat();
  if (new Set(credits.map(c=>c.kind+':'+c.id)).size !== credits.length) throw new ManualMembershipCreditError('Xero returned duplicate credit entries.');
  return credits;
}
export function planMembershipCredit(credits: Array<{id:string;kind:string;amount:number}>, amount: unknown, due: number) {
  const requested = creditMoney(amount);
  const available = Math.round(credits.reduce((sum,c)=>sum+c.amount,0)*100)/100;
  if (!requested || requested > due || requested > available) throw new ManualMembershipCreditError('Choose an amount within the unpaid balance and available prepaid credit.');
  let remaining = Math.round(requested*100);
  return credits.flatMap(c=>{const cents=Math.min(remaining,Math.round(c.amount*100));remaining-=cents;return cents?[{...c,amount:cents/100}]:[];});
}
