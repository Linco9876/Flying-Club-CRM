import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

function initializer(path, name) {
 const source=ts.createSourceFile(path,readFileSync(new URL(path,import.meta.url),'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
 let result;
 function visit(node) {
  if(ts.isVariableDeclaration(node)&&node.name.getText(source)===name) result=node.initializer;
  ts.forEachChild(node,visit);
 }
 visit(source); assert.ok(result, name);
 return ts.transpile(`(${(ts.isCallExpression(result)?result.arguments[0]:result).getText(source)})`);
}
const assignCode=initializer('../src/hooks/useManualBookingSupervision.ts','assignBooking');
const blocksCode=initializer('../src/components/Calendar/Calendar.tsx','getSupervisionBookingsForResource');
const booking={id:'booking',supervisingInstructorId:'old',startTime:new Date('2026-11-23T00:00Z'),endTime:new Date('2026-11-23T01:00Z')};
function assignment({available=true,reason=null,availabilityError=null}={}) {
 const calls=[],warnings=[],lock={current:null};
 const assign=runInNewContext(assignCode,{
  user:{id:'admin'},isCfi:true,assigningBookingIdRef:lock,setAssigningBookingId:()=>{},
  supabase:{rpc:async(name,args)=>{calls.push({name,args});return name==='supervisor_roster_available_for_slot'?{data:available,error:availabilityError}:{data:{supervisingInstructorName:'Instructor'},error:null};}},
  window:{prompt:message=>{warnings.push(message);return reason;}},
  getSupervisionDutyBlock:()=>null,requestBookingCalendarRefresh:()=>{},Date,
 });
 return {assign,calls,warnings,lock};
}
test('only the normal staff calendar exposes assigned supervision blocks',()=>{
 for(const isKioskMode of [true,false]) for(const isStaffCalendarUser of [true,false]) {
  const item={...booking,supervisionRequired:true,supervisionStatus:'assigned'};
  const getBlocks=runInNewContext(blocksCode,{isKioskMode,isStaffCalendarUser,showSupervisionBlocks:true,bookings:[item],optimisticBookingUpdates:{},isCancelledBooking:()=>false,isSameDay:()=>true,passesCalendarFilters:()=>true,Date});
  assert.equal(getBlocks('old',booking.startTime).length,isStaffCalendarUser&&!isKioskMode?1:0);
 }
});
test('shared kiosk supervision assignment does not warn for rostered Busy',async()=>{
 const h=assignment(); await h.assign(booking,'new');
 assert.equal(h.warnings.length,0);
 assert.equal(h.calls[1].args.p_availability_override_reason,null);
 assert.equal(h.calls[0].args.p_start_time,booking.startTime.toISOString());
 assert.equal(h.calls[0].args.p_end_time,booking.endTime.toISOString());
});
test('off duty warns and passes the recorded override reason',async()=>{
 const h=assignment({available:false,reason:'Instructor confirmed availability'});await h.assign(booking,'new');
 assert.match(h.warnings[0],/off duty/);
 assert.equal(h.calls[1].args.p_availability_override_reason,'Instructor confirmed availability');
});
for(const reason of [null,'short']) test(`off duty ${reason===null?'cancellation':'short reason'} does not assign`,async()=>{
 const h=assignment({available:false,reason});await assert.rejects(h.assign(booking,'new'));
 assert.equal(h.calls.length,1);assert.equal(h.lock.current,null);
});
test('availability read failure never silently assigns',async()=>{
 const h=assignment({availabilityError:{message:'offline'}});await assert.rejects(h.assign(booking,'new'),/Could not check/);
 assert.equal(h.calls.length,1);assert.equal(h.lock.current,null);
});
