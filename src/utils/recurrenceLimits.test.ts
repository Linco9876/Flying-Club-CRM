import assert from 'node:assert/strict';
import test from 'node:test';
import { buildRecurringStartTimes } from './bookingRecurrence.ts';
import { buildDefaultDowntimeRecurrence, buildRecurringDowntimeOccurrences, getDowntimeRecurrenceValidationError } from './calendarDowntime.ts';
import { normaliseRecurrenceLimit } from './recurrenceLimits.ts';
const start = new Date('2026-11-23T10:00:00');
const period = { startDate: '2026-11-23', endDate: '2026-11-23' };
const rule = { ...buildDefaultDowntimeRecurrence(), enabled: true, frequency: 'daily' as const, endMode: 'on' as const, untilDate: '2027-01-01' };
test('end-date booking and downtime repeats stop at the configured total', () => {
 for (const cap of [2, 12, 20, 52]) {
  assert.equal(buildRecurringStartTimes(start, rule, cap).length, Math.min(cap,40));
  assert.equal(buildRecurringDowntimeOccurrences(period, rule, cap).length, Math.min(cap,40));
 }
 assert.equal(buildRecurringStartTimes(start,rule).length,12);
 assert.equal(buildRecurringDowntimeOccurrences(period,rule).length,12);
});
test('counts above the setting and never-ending rules are rejected', () => {
 for (const invalid of [{...rule,endMode:'after',count:13},{...rule,endMode:'never'}]) {
  assert.throws(()=>buildRecurringStartTimes(start,invalid));
  assert.ok(getDowntimeRecurrenceValidationError(invalid as any,period.startDate));
  assert.throws(()=>buildRecurringDowntimeOccurrences(period,invalid as any));
 }
});
test('count includes first occurrence and shorter end dates are respected', () => {
 const after={...rule,endMode:'after' as const,count:3};
 assert.equal(buildRecurringStartTimes(start,after).length,3);
 assert.equal(buildRecurringDowntimeOccurrences(period,after).length,3);
 const until={...rule,untilDate:'2026-11-24'};
 assert.equal(buildRecurringStartTimes(start,until).length,2);
 assert.equal(buildRecurringDowntimeOccurrences(period,until).length,2);
});
test('recurrence default and safety bounds',()=>{
 for(const value of [undefined,null,0,1,53,NaN,2.5]) assert.equal(normaliseRecurrenceLimit(value),12);
 assert.equal(normaliseRecurrenceLimit(20),20);
});
