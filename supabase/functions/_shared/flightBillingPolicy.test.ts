import {assertEquals,assertThrows} from 'jsr:@std/assert@1';
import {flightCreditPlan} from './flightBillingPolicy.ts';
const base={choice:'prepaid',available:200,invoiceDue:200,cost:200,hasInvoice:false,enabled:true};
Deno.test('verified prepaid covers the invoice without a negative balance',()=>assertEquals(flightCreditPlan(base),{amount:200,awaitingTopup:false}));
Deno.test('insufficient prepaid cannot raise a discounted invoice',()=>{assertThrows(()=>flightCreditPlan({...base,available:199}),Error,'no discounted invoice');});
Deno.test('offline declaration preserves pricing without inventing a receipt',()=>assertEquals(flightCreditPlan({...base,choice:'pending_topup',available:0}),{amount:0,awaitingTopup:true}));
Deno.test('whole-flight PAYG applies only verified credit to its full PAYG invoice',()=>assertEquals(flightCreditPlan({...base,choice:'payg_credit',available:100,cost:300,invoiceDue:300}),{amount:100,awaitingTopup:false}));
Deno.test('PAYG keep-credit choice never consumes credit',()=>assertEquals(flightCreditPlan({...base,choice:'payg_no_credit'}).amount,0));
Deno.test('allocation switch off cannot consume credit',()=>assertEquals(flightCreditPlan({...base,enabled:false}).amount,0));
Deno.test('approved split allocation limits credit consumption',()=>assertEquals(flightCreditPlan({...base,choice:'other',splitCap:40}).amount,40));
Deno.test('approved prepaid split only requires credit for its prepaid portion',()=>{
  assertEquals(flightCreditPlan({...base,available:100,splitCap:100}).amount,100);
  assertThrows(()=>flightCreditPlan({...base,available:99,splitCap:100}),Error,'approved prepaid portion');
});
Deno.test('paid invoice cannot consume more credit',()=>assertEquals(flightCreditPlan({...base,hasInvoice:true,invoiceDue:0}).amount,0));
Deno.test('invalid balances never become allocations',()=>{for(const available of [NaN,Infinity,-1])assertThrows(()=>flightCreditPlan({...base,available}));});
