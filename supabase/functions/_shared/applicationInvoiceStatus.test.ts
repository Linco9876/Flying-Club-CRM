import {assertEquals, assertRejects} from 'jsr:@std/assert@1';
import {refreshApplicationInvoiceStatus} from './applicationInvoiceStatus.ts';
function harness(overrides:any={}) {
 const job:any={application_id:'app',user_id:'member',tenant_id:'tenant',contact_id:'contact',invoice_id:'invoice',invoice_number:'INV-1',amount:91.64,amount_outstanding:91.64,invoice_status:'AUTHORISED',...overrides};
 const events:any[]=[],rpcs:string[]=[],requests:any[]=[];
 let released=false;
 const invoice:any={InvoiceID:'invoice',Contact:{ContactID:'contact'},Type:'ACCREC',CurrencyCode:'AUD',Total:91.64,AmountDue:0,Status:'PAID'};
 const db:any={from:(_table:string)=>{let update:any;const q:any={select:()=>q,eq:()=>q,update:(v:any)=>{update=v;return q;},delete:()=>{released=true;return q;},insert:async(v:any)=>{events.push(v);return {data:null};},maybeSingle:async()=>({data:{...job}}),then:(resolve:any)=>{if(update)Object.assign(job,update);return Promise.resolve({data:null}).then(resolve);}};return q;},rpc:async(name:string)=>{rpcs.push(name);return {data:true};}};
 const caller:any={userId:'member',isStaff:false};
 const ctx={connection:{tenant_id:'tenant'}};
 const run=()=>refreshApplicationInvoiceStatus({db,ctx,applicationId:'app',caller,request:async(arg:any)=>{requests.push(arg);return {Invoices:[invoice]};}});
 return {job,events,rpcs,requests,invoice,caller,run,released:()=>released};
}
Deno.test('paid application refresh uses one invoice GET and preserves separate approval',async()=>{
 const h=harness();await h.run();assertEquals(h.job.invoice_status,'PAID');assertEquals(h.job.amount_outstanding,0);
 assertEquals(h.requests,[{path:'Invoices/invoice'}]);assertEquals(h.rpcs.includes('attach_membership_application_invoice'),true);
 assertEquals(h.events[0].details.approvalUnchanged,true);assertEquals(h.released(),true);
 await h.run();assertEquals(h.requests.length,1);assertEquals(h.events.length,1);
});
Deno.test('non-owner and different tenant cannot read the invoice',async()=>{
 const h=harness();h.caller.userId='other';await assertRejects(h.run);assertEquals(h.requests.length,0);
 const other=harness({tenant_id:'other'});await assertRejects(other.run);assertEquals(other.requests.length,0);
});
Deno.test('wrong contact or missing amount never marks an application paid',async()=>{
 for(const bad of [{Contact:{ContactID:'wrong'}},{AmountDue:undefined},{InvoiceID:'wrong'}]) {
  const h=harness();Object.assign(h.invoice,bad);await assertRejects(h.run);
  assertEquals(h.job.invoice_status,'AUTHORISED');assertEquals(h.events.length,0);assertEquals(h.released(),true);
 }
});
Deno.test('an invoice not yet created requires no Xero request',async()=>{
 const h=harness({invoice_id:null});await h.run();assertEquals(h.requests.length,0);
});
Deno.test('voided invoice is flagged for review rather than payment or approval',async()=>{
 const h=harness();h.invoice.Status='VOIDED';await h.run();assertEquals(h.job.status,'needs_review');assertEquals(h.rpcs.includes('attach_membership_application_invoice'),false);
});
