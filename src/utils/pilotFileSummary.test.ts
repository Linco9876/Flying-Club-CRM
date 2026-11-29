import test from 'node:test';
import assert from 'node:assert/strict';
import { coursesByRecentActivity, courseFlightTotals } from './pilotFileSummary.ts';

test('course default follows flight activity rather than course order or import date', () => {
  const courses = [{ id: 'old' }, { id: 'recent' }, { id: 'empty' }];
  const records = [
    { courseId: 'old', date: new Date('2023-01-01'), dualTimeMin: 60, soloTimeMin: 0 },
    { courseId: 'recent', date: new Date('2026-10-16'), dualTimeMin: 30, soloTimeMin: 12 },
  ];
  assert.deepEqual(coursesByRecentActivity(courses, records).map(c => c.id), ['recent', 'old', 'empty']);
  assert.equal(courses[0].id, 'old');
});

test('course totals separate dual and solo, exclude drafts and other courses', () => {
  const date = new Date();
  const records = [
    { courseId: 'rpc', date, dualTimeMin: 42, soloTimeMin: 18, status: 'locked' },
    { courseId: 'rpc', date, dualTimeMin: 60, soloTimeMin: 0, status: 'submitted' },
    { courseId: 'rpc', date, dualTimeMin: 60, soloTimeMin: 0, status: 'draft' },
    { courseId: 'xc', date, dualTimeMin: 120, soloTimeMin: 60, status: 'locked' },
  ];
  assert.deepEqual(courseFlightTotals(records, 'rpc'), { dual: 102, solo: 18 });
  assert.deepEqual(courseFlightTotals(records, 'empty'), { dual: 0, solo: 0 });
});
