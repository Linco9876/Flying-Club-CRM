import {assertEquals,assertRejects} from 'https://deno.land/std@0.224.0/assert/mod.ts';
import {waitForXeroSlot,xeroWorkload,xeroRateLimitMessage,isXeroRateError} from './xeroApiSlot.ts';
const context={workload:'test:read:invoices'};
const limits={minute:40,day:4500,spacing:1300,maxWait:30000};
Deno.test('contending requests never proceed after exhausting their attempts',async()=>{
 let calls=0,waits=0;
 await assertRejects(()=>waitForXeroSlot({rpc:async()=>{calls++;return {data:{granted:false,waitMs:1300}};}},limits,async()=>{waits++;},context),Error,'30 seconds');
 assertEquals(calls,8);assertEquals(waits,8);
});
Deno.test('only an explicitly granted slot permits a request',async()=>{
 let calls=0;
 await waitForXeroSlot({rpc:async()=>({data:{granted:++calls===3,waitMs:1300}})},limits,async()=>{},context);
 assertEquals(calls,3);
});
Deno.test('provider pauses and scheduling failures fail closed',async()=>{
 await assertRejects(()=>waitForXeroSlot({rpc:async()=>({data:{granted:false,waitMs:300000}})},limits,async()=>{throw new Error('Should not wait');},context),Error,'300 seconds');
 await assertRejects(()=>waitForXeroSlot({rpc:async()=>({error:new Error('Database unavailable')})},limits,async()=>{},context),Error,'scheduling is unavailable');
});

Deno.test('on a background reserve the SDK stops immediately and tracks only the collection', async () => {
 const workload=xeroWorkload('flight-status-worker','GET','Invoices/sensitive-id?query=contact');
 assertEquals(workload,'flight-status-worker:get:invoices');
 const error=await assertRejects(()=>waitForXeroSlot({rpc:async(name:string,args:any)=>{
  assertEquals(name,'claim_budgeted_xero_api_slot');
  assertEquals(args.is_background,true);
  assertEquals(args.request_workload,workload);
  return {data:{granted:false,reason:'background_budget',waitMs:500,waitUntil:'2026-12-21T22:58:58Z'}};
 }},limits,async()=>{throw new Error('Should not wait');},{workload,background:true}),Error,'busy');
 assertEquals(isXeroRateError(error),true);
 if(isXeroRateError(error)){
  assertEquals(error.reason,'background_budget');
  const message=xeroRateLimitMessage(error,Date.parse('2026-12-21T06:20:00Z'));
  assertEquals(message.includes('22 December'),true);
  assertEquals(message.includes('Bendigo time'),true);
 }
});
