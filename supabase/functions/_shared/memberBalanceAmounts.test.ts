import { customerCreditsByContact, openMemberCreditPage, remainingCustomerCredit, outstandingSalesInvoiceTotal } from './memberBalanceAmounts.ts';
import { readXeroPages } from './xeroPagedRead.ts';
const equal=(a:unknown,b:unknown)=>{if(a!==b)throw Error(`${a} != ${b}`)};
const fails=(fn:()=>unknown)=>{let threw=false;try{fn()}catch{threw=true}if(!threw)throw Error('Expected validation failure')};
const credit={Contact:{ContactID:'member'},Type:'RECEIVE-OVERPAYMENT',Status:'AUTHORISED',RemainingCredit:125,CurrencyCode:'AUD'};
Deno.test('both bulk prepaid collections use the supported Xero status filter', () => {
 for (const collection of ['Overpayments', 'Prepayments'] as const) {
  const url = new URL(openMemberCreditPage(collection, 2), 'https://api.xero.com/api.xro/2.0/');
  equal(url.pathname, `/api.xro/2.0/${collection}`);
  equal(url.searchParams.get('where'), 'Status=="AUTHORISED"');
  equal(url.searchParams.get('page'), '2');
  equal(url.searchParams.get('pageSize'), '100');
 }
});
Deno.test('remaining customer funds exclude spent, supplier, void and unrelated credits',()=>{
 equal(remainingCustomerCredit(credit,'member'),125);
 for(const patch of [{Type:'SPEND-OVERPAYMENT'},{Status:'VOIDED'},{Status:'DRAFT'},{Contact:{ContactID:'other'}},{RemainingCredit:0}]) equal(remainingCustomerCredit({...credit,...patch},'member'),0);
 equal(remainingCustomerCredit({...credit,Type:'ACCRECCREDIT',RemainingCredit:42.3},'member'),42.3);
 fails(()=>remainingCustomerCredit({...credit,RemainingCredit:undefined},'member'));
 fails(()=>remainingCustomerCredit({...credit,CurrencyCode:'USD'},'member'));
});
Deno.test('bulk credit totals isolate unavailable accounts from valid AUD balances', () => {
 const balances = customerCreditsByContact([
  credit,
  { ...credit, RemainingCredit: 0.27 },
  { ...credit, RemainingCredit: 0 },
  { ...credit, Type: 'SPEND-OVERPAYMENT', RemainingCredit: 50 },
  { ...credit, Contact: { ContactID: 'foreign' }, CurrencyCode: 'USD' },
  { ...credit, Contact: { ContactID: 'foreign' }, CurrencyCode: 'AUD' },
  { ...credit, Contact: { ContactID: 'incomplete' }, RemainingCredit: undefined },
  { ...credit, Contact: { ContactID: 'unlinked' } },
 ], new Set(['member', 'foreign', 'incomplete', 'no-credit']));
 equal(balances.get('member'), 125.27);
 equal(balances.get('foreign'), null);
 equal(balances.get('incomplete'), null);
 equal(balances.get('no-credit'), undefined);
 equal(balances.get('unlinked'), undefined);
});
Deno.test('only authorised sales invoices contribute remaining amounts, with currency and completeness checks',()=>{
 equal(outstandingSalesInvoiceTotal([{status:'AUTHORISED',amountDue:10.1},{status:'AUTHORISED',amountDue:0.2},...['PAID','VOIDED','DELETED','DRAFT','SUBMITTED'].map(status=>({status,amountDue:100}))]),10.3);
 fails(()=>outstandingSalesInvoiceTotal([{status:'AUTHORISED'}]));
 fails(()=>outstandingSalesInvoiceTotal([{status:'AUTHORISED',amountDue:4,currency:'USD'}]));
});
Deno.test('complete multi-page history and fail rather than return partial balances',async()=>{
 const rows=await readXeroPages(async page=>page===1?Array(100).fill(1):[2]);equal(rows.length,101);
 let threw=false;try{await readXeroPages(async()=>[1],1,2)}catch{threw=true}equal(threw,true);
});
