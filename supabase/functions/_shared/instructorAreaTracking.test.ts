import { assertEquals, assertThrows } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import {flightTrackingInstructor,resolveAreaTracking,invoiceAreaSnapshot} from './instructorAreaTracking.ts';
import {readOnlyXeroActions} from './billingActions.ts';
Deno.test('dual uses logged instructor, solo uses assigned supervisor, no assignment uses default',()=>{
 assertEquals(flightTrackingInstructor({instructor_id:'logged',solo_time:0,flight_duration:1,booking:{instructor_id:'booked',supervising_instructor_id:'supervisor'}}),'logged');
 assertEquals(flightTrackingInstructor({instructor_id:'logged',solo_time:1,flight_duration:1,booking:{supervising_instructor_id:'supervisor'}}),'supervisor');
 assertEquals(flightTrackingInstructor({instructor_id:null,solo_time:1,flight_duration:1,booking:{supervising_instructor_id:'supervisor'}}),'supervisor');
 assertEquals(flightTrackingInstructor({instructor_id:null,booking:null}),null);
 assertEquals(flightTrackingInstructor({instructor_id:'logged',solo_time:0.4,flight_duration:1.3,booking:{supervising_instructor_id:'supervisor'}}),'logged');
});
const categories=[{trackingCategoryId:'area',status:'ACTIVE',options:[{trackingOptionId:'lc',status:'ACTIVE'}]}];
const mapping={tenant_id:'bfc',category_id:'area',option_id:'lc'};
Deno.test('missing, wrong tenant and inactive Area mappings block billing',()=>{
 assertThrows(()=>resolveAreaTracking(null,categories,'bfc'));
 assertThrows(()=>resolveAreaTracking(mapping,categories,'other'));
 assertThrows(()=>resolveAreaTracking(mapping,[{...categories[0],status:'ARCHIVED'}],'bfc'));
 assertThrows(()=>resolveAreaTracking(mapping,[{...categories[0],options:[]}],'bfc'));
 assertEquals(resolveAreaTracking(mapping,categories,'bfc'),{TrackingCategoryID:'area',TrackingOptionID:'lc'});
 assertEquals(readOnlyXeroActions.has('save-instructor-area-mappings'),true);
 assertEquals(readOnlyXeroActions.has('sync-flight-invoice'),false);
});
Deno.test('new snapshots carry both categories; saved snapshots survive changed mappings without Xero calls',async()=>{
 let stored:any=null;let key='';let catalogCalls=0;
 const client={from:(table:string)=>{
   const q:any={select:()=>q,eq:(field:string,value:any)=>{if(field==='mapping_key')key=value;return q;},maybeSingle:async()=>({data:table==='invoice_tracking_snapshots'?stored:mapping,error:null}),upsert:async(row:any)=>{stored={tracking:row.tracking};return{error:null};}};return q;
 }};
 const input={entityType:'flight' as const,entityId:'flight',tenantId:'bfc',instructorId:null,aircraftTracking:[{TrackingCategoryID:'aircraft',TrackingOptionID:'plane'}],categories:async()=>{catalogCalls++;return categories;}};
 const tracking=await invoiceAreaSnapshot(client,input);
 assertEquals(key,'flying-school');assertEquals(tracking.length,2);
 assertEquals(await invoiceAreaSnapshot(client,{...input,instructorId:'different'}),tracking);
 assertEquals(catalogCalls,1);
});
