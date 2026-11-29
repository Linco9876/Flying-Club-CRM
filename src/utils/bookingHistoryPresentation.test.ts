import { test } from 'node:test';
import assert from 'node:assert/strict';
import { usefulBookingHistory, historyActionLabel, historyActionDetails } from './bookingHistoryPresentation.ts';
const entry = { id: 'a', recordId: 'booking', source: 'Booking', at: '2026-09-30T01:00:00Z', action: 'UPDATE', before: {}, after: {} };
test('hides timestamp and assessment-only updates', () => {
  assert.equal(usefulBookingHistory([{...entry, before:{updated_at:'old'}, after:{updated_at:'new', duty_assessment:{changed:true}, medical_eligibility_snapshot:{valid:true}}}]).length,0);
});
test('keeps useful changes and drops internal fields from mixed updates', () => {
  const [result] = usefulBookingHistory([{...entry, before:{aircraft_id:'old', updated_at:'old'}, after:{aircraft_id:'new', updated_at:'new'}}]);
  assert.deepEqual(result.fields,['aircraft_id']);
  assert.equal(historyActionLabel(result),'Aircraft changed');
});
test('deduplicates mirrored writes but preserves separate writes and logs', () => {
  const changed={...entry,before:{notes:'before'},after:{notes:'after'}};
  assert.equal(usefulBookingHistory([changed,{...changed,id:'b',action:'update'}]).length,1);
  assert.equal(usefulBookingHistory([changed,{...changed,id:'b',recordId:'another-log'}]).length,2);
  assert.equal(usefulBookingHistory([changed,{...changed,id:'b',at:'2026-09-30T01:01:00Z'}]).length,2);
});
test('retains deletion and prefers recorded creation over timestamp fallback', () => {
  assert.equal(usefulBookingHistory([{...entry,action:'DELETE'}]).length,1);
  assert.equal(usefulBookingHistory([{...entry,action:'insert'},{...entry,id:'fallback',action:'Created (record timestamp)'}]).length,1);
});
test('keeps supervision and override reasons without raw assessments', () => {
  const [result]=usefulBookingHistory([{...entry, action:'cfi_supervisor_reassigned',before:{supervisingInstructorId:'old'},after:{supervisingInstructorId:'new'},metadata:{dutyOverrideReason:'Approved extension',dutyAssessment:{internal:true},rosterAvailabilityOverridden:true}}]);
  assert.deepEqual(result.fields,['supervising_instructor_id']);
  assert.deepEqual(result.metadata,{duty_override_reason:'Approved extension',roster_availability_overridden:true});
});

test('cancellation hides automatic changes in title but retains snapshots and fields', () => {
  const [result]=usefulBookingHistory([{...entry,before:{status:'confirmed',supervision_required:true},after:{status:'cancelled',supervision_required:false,cancelled_at:'2026-11-23',cancelled_by:'actor',cancellation_reason_name:'Weather',cancellation_fee_type:'none',cancellation_fee_amount:0,duty_assessment:{internal:true}}}]);
  assert.equal(historyActionLabel(result),'Cancelled');
  assert.deepEqual(historyActionDetails(result),['Reason: Weather','No cancellation fee']);
  assert.ok(result.fields?.includes('supervision_required'));
  assert.deepEqual(result.after?.duty_assessment,{internal:true});
});
test('fee summary does not imply payment and missing fee is not treated as zero', () => {
  const cancelled={...entry,before:{status:'confirmed'},after:{status:'cancelled',cancellation_notes:'Late notice',cancellation_fee_amount:'45.50'}};
  assert.deepEqual(historyActionDetails(cancelled),['Reason not recorded','Late notice','Fee recorded for review: $45.50']);
  assert.deepEqual(historyActionDetails({...cancelled,after:{status:'cancelled'}}),['Reason not recorded','Fee not recorded']);
});
test('soft delete, no show, reinstatement and reschedule have simple labels', () => {
  assert.equal(historyActionLabel({...entry,after:{deletedAt:'2026-11-23'}}),'Cancelled');
  assert.equal(historyActionLabel({...entry,after:{status:'no-show'}}),'Marked as no-show');
  assert.equal(historyActionLabel({...entry,before:{status:'cancelled'},after:{status:'confirmed'}}),'Reinstated');
  assert.equal(historyActionLabel({...entry,before:{start_time:'old'},after:{start_time:'new'}}),'Rescheduled');
  assert.equal(historyActionLabel({...entry,source:'Flight log',fields:['dual_time','solo_time','flight_duration']}),'Updated');
});
