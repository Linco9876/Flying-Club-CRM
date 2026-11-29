import test from 'node:test';
import assert from 'node:assert/strict';
import { groundSessionTimes, localDateTimeInputToIso, toLocalDateTimeInputValue, offsetDateInputValue, validDateTimeRange } from './logDateTime.ts';

test('cleared and incomplete time edits do not throw or produce a timestamp', () => {
  for (const value of ['', 'not-a-date', '2026-11-']) {
    assert.equal(localDateTimeInputToIso(value), '');
    assert.equal(groundSessionTimes(value, 1), null);
  }
});
test('local input round trips without shifting the displayed hour', () => {
  const value = '2026-11-18T14:30';
  assert.equal(toLocalDateTimeInputValue(localDateTimeInputToIso(value)), value);
});
test('changing start moves finish and retains duration', () => {
  const first = groundSessionTimes('2026-11-18T14:30', 1)!;
  const next = groundSessionTimes('2026-11-18T15:30', 1)!;
  assert.equal(new Date(next.end_time).getTime() - new Date(first.end_time).getTime(), 3600000);
  assert.equal(toLocalDateTimeInputValue(next.end_time), '2026-11-18T16:30');
});
test('duration rounds to quarter hours and finish can cross midnight', () => {
  const result = groundSessionTimes('2026-11-18T23:45', 0.6)!;
  assert.equal(result.duration_hours, 0.75);
  assert.equal(toLocalDateTimeInputValue(result.end_time), '2026-11-19T00:30');
  for (const hours of [0, -1, NaN, Infinity]) assert.equal(groundSessionTimes('2026-11-18T14:30', hours), null);
});

test('invalid calendar dates and partial edits never roll into another date', () => {
  for (const date of ['', '2026-', '2026-02-30', '2026-13-01', '2026-11-18T']) {
    assert.equal(offsetDateInputValue(date, 1), '');
  }
  assert.equal(localDateTimeInputToIso('2026-02-30T12:00'), '');
  assert.equal(localDateTimeInputToIso('2026-11-18T24:00'), '');
  assert.equal(offsetDateInputValue('2026-12-31', 1), '2027-01-01');
  assert.equal(offsetDateInputValue('2024-02-28', 1), '2024-02-29');
});
test('save validation rejects missing or reversed times but accepts overnight sessions', () => {
  for (const [start, end] of [['',''], ['2026-11-18T09:00',''], ['oops','2026-11-18T10:00'], ['2026-11-18T10:00','2026-11-18T09:00']]) {
    assert.equal(validDateTimeRange(start, end), false);
  }
  assert.equal(validDateTimeRange('2026-11-18T23:30','2026-11-19T00:30'), true);
});
