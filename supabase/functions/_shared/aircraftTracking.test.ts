import {assertEquals, assertThrows} from 'https://deno.land/std@0.224.0/assert/mod.ts';
import {findExistingAircraftTracking} from './aircraftTracking.ts';
import {readOnlyXeroActions} from './billingActions.ts';
const categories=[{trackingCategoryId:'aircraft',name:'Aircraft',status:'ACTIVE',options:[{trackingOptionId:'biu',name:'VH-BIU',status:'ACTIVE'},{trackingOptionId:'jhs',name:'VH-JHS',status:'ACTIVE'}]}];
Deno.test('duplicate resolves its own existing option without creating Xero data',()=>{
 const result=findExistingAircraftTracking(categories,{categoryId:'aircraft',optionName:' VH-JHS '});
 assertEquals(result.option.trackingOptionId,'jhs'); assertEquals(result.optionCreated,false);
 assertEquals(readOnlyXeroActions.has('link-existing-aircraft-tracking'),true);
 assertEquals(readOnlyXeroActions.has('ensure-aircraft-tracking'),false);
});
Deno.test('invalid IDs, absent options and archived options fail closed',()=>{
 assertThrows(()=>findExistingAircraftTracking(categories,{categoryId:'stale',categoryName:'Aircraft',optionName:'VH-JHS'}));
 assertThrows(()=>findExistingAircraftTracking(categories,{categoryName:'Aircraft',optionName:'VH-NEW'}));
 assertThrows(()=>findExistingAircraftTracking([{...categories[0],options:[{trackingOptionId:'jhs',name:'VH-JHS',status:'ARCHIVED'}]}],{categoryName:'Aircraft',optionName:'VH-JHS'}));
});
