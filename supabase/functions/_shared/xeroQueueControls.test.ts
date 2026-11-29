import { assertEquals, assertThrows, assertRejects } from 'jsr:@std/assert';
import { assertQueueRetryAllowed, claimPendingXeroQueueItem } from './xeroQueueControls.ts';
Deno.test('retry never revives cancelled, completed or running work, or an uncertain accounting operation',()=>{
 for(const status of ['cancelled','synced','processing','pending'])assertThrows(()=>assertQueueRetryAllowed(status));
 for(const op of ['reserved','confirmed','needs_review','failed'])assertThrows(()=>assertQueueRetryAllowed('needs_review',op));
 assertQueueRetryAllowed('failed');assertQueueRetryAllowed('needs_review');
});
Deno.test('manual queue claim is conditional and a second processor cannot claim the same job',async()=>{
 let claimed=false;const filters:any[]=[];
 const client={from:()=>{const q:any={update:()=>q,eq:(...args:any[])=>{filters.push(args);return q;},select:()=>q,maybeSingle:async()=>{const data=claimed?null:{id:'job',status:'processing'};claimed=true;return {data,error:null};}};return q;}};
 assertEquals((await claimPendingXeroQueueItem(client,'job','admin')).status,'processing');
 await assertRejects(()=>claimPendingXeroQueueItem(client,'job','admin'));
 assertEquals(filters.some(([key,value])=>key==='status'&&value==='pending'),true);
});
