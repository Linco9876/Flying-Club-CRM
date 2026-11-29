import { assertEquals, assertRejects } from 'jsr:@std/assert';
import { splitPaymentLimit } from './flightChargeSplit.ts';
function client(status: string|null, paid=0, failure=false) {
  return {from(table:string) {
    const result=table==='stripe_connect_settings'?{stripe_mode:'test'}:table==='payment_reconciliation_cases'?[]:table==='flight_logs'?{charge_split_status:status}:table==='flight_charge_split_approvals'?{allocations:[{destination:'payment',paymentMethodId:'stripe',amount:110},{destination:'bfc_ops',amount:30}]}:[{amount:paid}];
    const response={data:result,error:failure?new Error('Database unavailable'):null};
    const query:any={select:()=>query,limit:()=>query,eq:()=>query,neq:()=>query,single:async()=>response,maybeSingle:async()=>response,then:(resolve:any)=>Promise.resolve(response).then(resolve)};
    return query;
  }};
}
Deno.test('pending approval blocks every payment method and invoice creation',async()=>{
  await assertRejects(()=>splitPaymentLimit(client('pending'),'flight'),Error,'awaiting admin');
  await assertRejects(()=>splitPaymentLimit(client('pending'),'flight','stripe'),Error,'awaiting admin');
});
Deno.test('approved card cap excludes club-funded amounts and prior receipts',async()=>{
  assertEquals(await splitPaymentLimit(client('approved',30),'flight','stripe'),8000);
  assertEquals(await splitPaymentLimit(client('approved'),'flight','unapproved-method'),0);
  assertEquals(await splitPaymentLimit(client('approved',110),'flight','stripe'),0);
});
Deno.test('ordinary flights are unaffected and lookup errors fail closed',async()=>{
  assertEquals(await splitPaymentLimit(client(null),'flight','stripe'),null);
  await assertRejects(()=>splitPaymentLimit(client('approved',0,true),'flight','stripe'),Error,'Database unavailable');
});
