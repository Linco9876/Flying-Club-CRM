import {eligibleMembershipCredits,planMembershipCredit,validateMembershipCreditInvoice} from './manualMembershipCredit.ts';
import {manualMembershipCreditAction} from './manualMembershipCreditAction.ts';
const ok=(v:unknown)=>{if(!v)throw Error('Assertion failed');};
const fails=async(fn:()=>unknown)=>{let failed=false;try{await fn();}catch{failed=true;}ok(failed);};
const pid='11111111-1111-4111-8111-111111111111',rid='22222222-2222-4222-8222-222222222222';
function fixture(options:{failWrite?:number;failSync?:boolean;credit?:number}={}) {
 const period={id:pid,xero_invoice_id:'invoice',xero_tenant_id:'tenant',xero_origin_verified:true,amount_due:100,fee_disposition:'invoiced'};
 const invoice={InvoiceID:'invoice',Contact:{ContactID:'contact'},Type:'ACCREC',Status:'AUTHORISED',CurrencyCode:'AUD',Total:100,AmountDue:100,InvoiceNumber:'INV-1'};
 const rows:Record<string,any[]>={manual_membership_credit_requests:[],membership_status_events:[],membership_invoice_locks:[],xero_invoice_portal_payments:[],payment_reconciliation_cases:[],manual_flight_invoice_reviews:[]};let writes=0,syncs=0;
 const db={rpc:async(_name:string,{p_invoice_id,p_token}:any)=>{
   if(rows.membership_invoice_locks.some(row=>row.invoice_id===p_invoice_id))return{data:false};
   rows.membership_invoice_locks.push({invoice_id:p_invoice_id,token:p_token});return{data:true};
 },from:(table:string)=>{
   const filters:Array<(r:any)=>boolean>=[];
   let mode='select',payload:any;
   const q:any={select:()=>q,eq:(k:string,v:any)=>{filters.push(r=>r[k]===v);return q;},in:(k:string,v:any[])=>{filters.push(r=>v.includes(r[k]));return q;},limit:()=>q,insert:(p:any)=>{mode='insert';payload=p;return q;},update:(p:any)=>{mode='update';payload=p;return q;},delete:()=>{mode='delete';return q;},maybeSingle:()=>q.then((r:any)=>({...r,data:r.data?.[0]||null})),then:(resolve:any)=>{
    let data=rows[table].filter(r=>filters.every(f=>f(r)));
    if(mode==='insert'){const row={status:'processing',...payload};rows[table].push(row);data=[row];}
    if(mode==='update')data.forEach(r=>Object.assign(r,payload));
    if(mode==='delete')rows[table]=rows[table].filter(r=>!data.includes(r));
    return Promise.resolve({data,error:null}).then(resolve);
   }};return q;
 }};
 const args:any={db,body:{action:'apply-membership-credit',periodId:pid,requestId:rid,invoiceId:'invoice',expectedDue:100,amount:60,confirm:true},actorId:'admin',tenantId:'tenant',today:'2026-11-13',getPeriod:async()=>({period,membership:{id:'membership',user_id:'user',legal_status:'current'}}),getMember:async()=>({xero_contact_id:'contact'}),syncInvoice:async()=>{syncs++;if(options.failSync)throw Error('database unavailable');return{paid:invoice.AmountDue===0};},request:async(a:any)=>{
  if(a.method==='PUT'){writes++;if(options.failWrite===writes)throw Error('connection lost');invoice.AmountDue-=a.body.Allocations[0].Amount;return{Allocations:[{AllocationID:'allocation-'+writes,...a.body.Allocations[0]}]};}
  if(a.path.startsWith('Invoices/'))return{Invoices:[{...invoice}]};
  if(a.path.startsWith('Overpayments?'))return{Overpayments:[{Contact:{ContactID:'contact'},Status:'AUTHORISED',Type:'RECEIVE-OVERPAYMENT',CurrencyCode:'AUD',RemainingCredit:options.credit??80,OverpaymentID:'credit'}]};
  return{Prepayments:[]};
 }};
 return{args,rows,invoice,period,counts:()=>({writes,syncs})};
}
Deno.test('credit rules reject supplier credit, wrong contacts, invalid money and over-allocation',async()=>{
 const base={Contact:{ContactID:'c'},Status:'AUTHORISED',Type:'RECEIVE-OVERPAYMENT',CurrencyCode:'AUD',RemainingCredit:50,OverpaymentID:'one'};
 ok(eligibleMembershipCredits([base,{...base,Type:'SPEND-OVERPAYMENT'},{...base,Contact:{ContactID:'other'}}],'c','overpayment').length===1);
 for(const RemainingCredit of [NaN,-1,undefined,'50'])await fails(()=>eligibleMembershipCredits([{...base,RemainingCredit}],'c','overpayment'));
 await fails(()=>eligibleMembershipCredits([{...base,CurrencyCode:'USD'}],'c','overpayment'));
 for(const amount of [0,-1,81,1.001,NaN])await fails(()=>planMembershipCredit([{id:'a',kind:'overpayment',amount:80}],amount,100));
 ok(planMembershipCredit([{id:'a',kind:'overpayment',amount:20},{id:'b',kind:'prepayment',amount:50}],60,100).map(c=>c.amount).join(',')==='20,40');
});
Deno.test('invoice must belong to verified period, tenant and contact',async()=>{
 const f=fixture();validateMembershipCreditInvoice(f.invoice,f.period,'contact','tenant');
 for(const patch of [{CurrencyCode:'USD'},{Status:'VOIDED'},{Total:99},{AmountDue:NaN},{Contact:{ContactID:'other'}}])await fails(()=>validateMembershipCreditInvoice({...f.invoice,...patch},f.period,'contact','tenant'));
 await fails(()=>validateMembershipCreditInvoice(f.invoice,{...f.period,xero_origin_verified:false},'contact','tenant'));
});
Deno.test('preview and missing confirmation perform no Xero writes',async()=>{
 const f=fixture();f.args.body.action='preview-membership-credit';const p=await manualMembershipCreditAction(f.args);ok(p.maximumAmount===80&&f.counts().writes===0);
 f.args.body.action='apply-membership-credit';f.args.body.confirm=false;await fails(()=>manualMembershipCreditAction(f.args));ok(f.counts().writes===0);
});
Deno.test('partial credit is applied once, audited and replayed without a second allocation',async()=>{
 const f=fixture();const result=await manualMembershipCreditAction(f.args);ok(result.remaining===40&&result.applied===60);
 await manualMembershipCreditAction(f.args);ok(f.counts().writes===1&&f.counts().syncs===1);
 ok(f.rows.membership_status_events.length===2&&f.rows.manual_membership_credit_requests[0].status==='succeeded');
});
Deno.test('full credit clears invoice and insufficient credit or stale preview cannot write',async()=>{
 const f=fixture({credit:100});f.args.body.amount=100;ok((await manualMembershipCreditAction(f.args)).paid);
 const stale=fixture();stale.invoice.AmountDue=90;await fails(()=>manualMembershipCreditAction(stale.args));ok(stale.counts().writes===0);
 const short=fixture({credit:20});await fails(()=>manualMembershipCreditAction(short.args));ok(short.counts().writes===0);
});
Deno.test('lost Xero response or failed local sync blocks all subsequent attempts for that invoice',async()=>{
 for(const options of [{failWrite:1},{failSync:true}]){
  const f=fixture(options);await fails(()=>manualMembershipCreditAction(f.args));ok(f.rows.manual_membership_credit_requests[0].status==='needs_review');
  f.args.body.requestId='33333333-3333-4333-8333-333333333333';await fails(()=>manualMembershipCreditAction(f.args));ok(f.counts().writes===1);
 }
});
Deno.test('concurrent confirmation produces only one allocation',async()=>{
 const f=fixture();const outcomes=await Promise.allSettled([manualMembershipCreditAction(f.args),manualMembershipCreditAction(f.args)]);ok(outcomes.some(r=>r.status==='fulfilled'));ok(f.counts().writes===1);
});
Deno.test('pending payments and reconciliation cases block credit application',async()=>{
 for(const table of ['xero_invoice_portal_payments','payment_reconciliation_cases']){
  const f=fixture();f.rows[table].push(table==='xero_invoice_portal_payments'?{xero_invoice_id:'invoice',status:'pending'}:{invoice_id:'invoice',status:'open'});
  await fails(()=>manualMembershipCreditAction(f.args));ok(f.counts().writes===0);
 }
});

Deno.test('pending flight corrections and invoice edits reserve contact credit during membership approval',async()=>{
 for (const field of ['quote->overpaymentOperation->>contactId', 'quote->invoiceEdit->>heldContactId']) {
 const f=fixture();
 f.rows.manual_flight_invoice_reviews.push({flight_log_id:'flight',status:'correction_required',[field]:'contact'});
 await fails(()=>manualMembershipCreditAction(f.args));
 ok(f.counts().writes===0&&f.rows.manual_membership_credit_requests.length===0&&f.rows.membership_invoice_locks.length===0);
 f.rows.manual_flight_invoice_reviews.length=0;
 const result=await manualMembershipCreditAction(f.args);
 ok(result.applied===60&&f.rows.membership_invoice_locks.length===0);
 }
});
