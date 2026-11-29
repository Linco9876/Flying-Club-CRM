import { assertEquals, assertThrows, assertRejects } from 'jsr:@std/assert';
import { reversalSnapshot, isReversalEvent, assertNoPaymentReconciliationHold, ingestStripeReversal } from './paymentReconciliation.ts';
import { verifyExistingAllocation } from './creditAllocationRecovery.ts';
import { resolveReceiptAccount } from './paymentAccountMapping.ts';
Deno.test('refunds and disputes are recognised; ordinary payments are not reversals',()=>{
 for(const type of ['refund.created','refund.updated','refund.failed','charge.dispute.created','charge.dispute.closed'])assertEquals(isReversalEvent(type),true);
 assertEquals(isReversalEvent('payment_intent.succeeded'),false);
});
Deno.test('refund snapshots use cents and reject mixed environments and malformed amounts',()=>{
 const event={id:'evt_1',type:'refund.updated',created:100,livemode:true};
 const refund={id:'re_1',amount:3000,currency:'aud',status:'succeeded',payment_intent:'pi_1'};
 assertEquals(reversalSnapshot(event,refund,null,'live').amountCents,3000);
 assertThrows(()=>reversalSnapshot(event,refund,null,'test'),Error,'mode mismatch');
 assertThrows(()=>reversalSnapshot(event,{...refund,amount:0.3},null,'live'),Error,'Invalid');
});
Deno.test('open reconciliation prevents collection and database failures fail closed',async()=>{
 const client=(data:any,error:any=null)=>({from:()=>{const q:any={select:()=>q,eq:()=>q,single:async()=>({data:{stripe_mode:'test'},error}),maybeSingle:async()=>({data:{stripe_mode:'test'},error}),limit:async()=>({data,error})};return q;}});
 await assertRejects(()=>assertNoPaymentReconciliationHold(client([{id:'open'}]),{flightId:'f'}),Error,'requires administrator');
 await assertRejects(()=>assertNoPaymentReconciliationHold(client(null,new Error('Unavailable')),{invoiceId:'i'}),Error,'Unavailable');
 await assertNoPaymentReconciliationHold(client([]),{flightId:'f'});
});
Deno.test('recover only a full existing allocation for the correct member and invoice',()=>{
 const expected={contactId:'c',invoiceId:'i',amount:110};
 const credit={Contact:{ContactID:'c'},Status:'AUTHORISED',Allocations:[{AllocationID:'a',Invoice:{InvoiceID:'i'},Amount:110}]};
 assertEquals(verifyExistingAllocation(credit,'a',expected).amountCents,11000);
 assertThrows(()=>verifyExistingAllocation(credit,'a',{...expected,contactId:'other'}),Error,'different member');
 assertThrows(()=>verifyExistingAllocation(credit,'a',{...expected,invoiceId:'other'}),Error,'not attached');
 assertThrows(()=>verifyExistingAllocation(credit,'a',{...expected,amount:111}),Error,'full receipt');
 assertThrows(()=>verifyExistingAllocation({...credit,Status:'VOIDED'},'a',expected),Error,'no longer valid');
});
Deno.test('receipt mapping supports no-code bank IDs and excludes expense or revenue accounts',()=>{
 const bank={accountId:'bank',type:'BANK',status:'ACTIVE'};
 assertEquals(resolveReceiptAccount([bank],'bank'),{AccountID:'bank'});
 for(const type of ['EXPENSE','REVENUE','CURRLIAB'])assertThrows(()=>resolveReceiptAccount([{...bank,type,enablePaymentsToAccount:true}],'bank'),Error,'bank account');
 assertThrows(()=>resolveReceiptAccount([{...bank,status:'ARCHIVED'}],'bank'),Error,'archived');
 assertThrows(()=>resolveReceiptAccount([bank],''),Error,'Configure');
});

Deno.test('allocation recovery rejects zero, negative and missing amounts',()=>{
 for(const amount of [0,-1,NaN,Infinity]) {
  const credit={Contact:{ContactID:'c'},Status:'AUTHORISED',Allocations:[{AllocationID:'a',Invoice:{InvoiceID:'i'},Amount:amount}]};
  assertThrows(()=>verifyExistingAllocation(credit,'a',{contactId:'c',invoiceId:'i',amount}));
 }
});

Deno.test('provider simulator: refund lookup, checkout fallback and durable ingestion; no financial writes',async()=>{
 const original=globalThis.fetch;const calls:string[]=[];const saved:any[]=[];
 const client={from(table:string){const q:any={select:()=>q,eq:()=>q,maybeSingle:async()=>({data:{stripe_user_id:'acct_fixture'},error:null}),limit:async()=>({data:[{xero_invoice_id:'invoice'}],error:null})};if(!['stripe_connect_settings','xero_invoice_portal_payments'].includes(table))throw new Error('Unexpected ledger write');return q;},rpc:async(name:string,args:any)=>{assertEquals(name,'record_payment_reversal');saved.push(args.p_event);return {error:null};}};
 const event={id:'evt_refund',type:'refund.updated',account:'acct_fixture',created:100,livemode:false,data:{object:{id:'re_fixture'}}};
 try {
  globalThis.fetch=async(input:any,init:any)=>{const url=String(input);calls.push(url);assertEquals(init.method,undefined);assertEquals(init.headers['Stripe-Account'],'acct_fixture');
   return new Response(JSON.stringify(url.includes('/refunds/')?{id:'re_fixture',amount:3000,currency:'aud',status:'succeeded',charge:'ch_fixture'}:url.includes('/charges/')?{payment_intent:'pi_fixture'}:{id:'pi_fixture',livemode:false,metadata:{}}));};
  await ingestStripeReversal(client,event,'test','fixture-key');
  assertEquals(calls.length,3);assertEquals(saved[0].invoiceId,'invoice');assertEquals(saved[0].paymentIntentId,'pi_fixture');assertEquals(saved[0].amountCents,3000);
  await assertRejects(()=>ingestStripeReversal(client,{...event,account:'acct_other'},'test','fixture-key'),Error,'different connected account');
  globalThis.fetch=async()=>new Response('Unavailable',{status:503});
  await assertRejects(()=>ingestStripeReversal(client,event,'test','fixture-key'),Error,'Unable to verify');
  assertEquals(saved.length,1);
 }finally{globalThis.fetch=original;}
});

Deno.test('changing provider test mode cannot bypass a live flight refund hold',async()=>{
 let selectedMode='';
 const client={from(table:string){const q:any={select:()=>q,eq:(key:string,value:any)=>{if(table==='payment_reconciliation_cases'&&key==='mode')selectedMode=value;return q;},single:async()=>({data:{stripe_mode:'live'},error:null}),maybeSingle:async()=>({data:{stripe_mode:'test'},error:null}),limit:async()=>({data:selectedMode==='live'?[{id:'hold'}]:[],error:null})};return q;}};
 await assertRejects(()=>assertNoPaymentReconciliationHold(client,{flightId:'live-flight'}),Error,'requires administrator');
 assertEquals(selectedMode,'live');
});
