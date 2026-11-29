import {assertEquals,assertRejects} from 'https://deno.land/std@0.224.0/assert/mod.ts';
import {waitForXeroSlot} from './xeroApiSlot.ts';
const limits={minute:40,day:4500,spacing:1300,maxWait:30000};
Deno.test('contending requests never proceed after exhausting their attempts',async()=>{
 let calls=0,waits=0;
 await assertRejects(()=>waitForXeroSlot({rpc:async()=>{calls++;return {data:{granted:false,waitMs:1300}};}},limits,async()=>{waits++;}),Error,'30 seconds');
 assertEquals(calls,8);assertEquals(waits,8);
});
Deno.test('only an explicitly granted slot permits a request',async()=>{
 let calls=0;
 await waitForXeroSlot({rpc:async()=>({data:{granted:++calls===3,waitMs:1300}})},limits,async()=>{});
 assertEquals(calls,3);
});
Deno.test('provider pauses and scheduling failures fail closed',async()=>{
 await assertRejects(()=>waitForXeroSlot({rpc:async()=>({data:{granted:false,waitMs:300000}})},limits,async()=>{throw new Error('Should not wait');}),Error,'300 seconds');
 await assertRejects(()=>waitForXeroSlot({rpc:async()=>({error:new Error('Database unavailable')})},limits,async()=>{}),Error,'scheduling is unavailable');
});
