import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAbsenceDateTime } from './instructorAbsenceTime.ts';

test('Linda can start at 14:00 when her absence ends at 14:00', () => {
  const day = new Date(2026, 9, 5);
  const absenceStart = buildAbsenceDateTime(day, '09:00:00', 'start');
  const absenceEnd = buildAbsenceDateTime(day, '14:00:00', 'end');
  const overlaps = (start: Date, end: Date) => start < absenceEnd && end > absenceStart;
  assert.equal(overlaps(new Date(2026, 9, 5, 14), new Date(2026, 9, 5, 15)), false);
  assert.equal(overlaps(new Date(2026, 9, 5, 13, 59), new Date(2026, 9, 5, 15)), true);
  assert.equal(overlaps(new Date(2026, 9, 5, 8), new Date(2026, 9, 5, 9)), false);
});

test('missing times cover the entire day up to next midnight', () => {
  const day = new Date(2026, 9, 5);
  assert.equal(buildAbsenceDateTime(day, null, 'start').getTime(), day.getTime());
  assert.equal(buildAbsenceDateTime(day, null, 'end').getTime(), new Date(2026, 9, 6).getTime());
  assert.equal(buildAbsenceDateTime(day, '14:00:30', 'end').getSeconds(), 30);
  assert.equal(buildAbsenceDateTime(day, '14:00', 'end').getSeconds(), 0);
});
