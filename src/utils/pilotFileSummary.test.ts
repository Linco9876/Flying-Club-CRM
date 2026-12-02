import test from 'node:test';
import assert from 'node:assert/strict';
import { coursesByRecentActivity, courseFlightTotals, selectCurrentCourseProgress } from './pilotFileSummary.ts';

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

test('a new enrolment is current even when older courses have more recorded progress', () => {
  const progress = [
    { course: { id: 'rpc' }, isComplete: true, recordsCount: 20 },
    { course: { id: 'legacy' }, isComplete: false, recordsCount: 10 },
    { course: { id: 'xc' }, isComplete: false, recordsCount: 0 },
  ];
  const enrolments = [
    { courseId: 'rpc', status: 'active' as const, enrolledAt: new Date('2026-01-01') },
    { courseId: 'xc', status: 'active' as const, enrolledAt: new Date('2026-10-16') },
  ];

  assert.equal(selectCurrentCourseProgress(progress, enrolments, [])?.course.id, 'xc');
});

test('the current active course follows enrolment and lesson dates, ignoring draft activity', () => {
  const progress = ['older', 'newer'].map(id => ({ course: { id }, isComplete: false, recordsCount: 1 }));
  const enrolments = [
    { courseId: 'older', status: 'active' as const, enrolledAt: new Date('2026-01-01') },
    { courseId: 'newer', status: 'active' as const, enrolledAt: new Date('2026-10-16') },
  ];
  const olderLesson = { courseId: 'older', date: new Date('2026-11-10'), dualTimeMin: 60, soloTimeMin: 0 };
  const newerDraft = { courseId: 'newer', date: new Date('2026-11-20'), dualTimeMin: 0, soloTimeMin: 0, status: 'draft' };

  assert.equal(selectCurrentCourseProgress(progress, enrolments, [])?.course.id, 'newer');
  assert.equal(selectCurrentCourseProgress(progress, enrolments, [olderLesson, newerDraft])?.course.id, 'older');
});

test('legacy lesson history can identify the current course, unless it is complete or withdrawn', () => {
  const progress = [
    { course: { id: 'completed' }, isComplete: true, recordsCount: 20 },
    { course: { id: 'withdrawn' }, isComplete: false, recordsCount: 8 },
    { course: { id: 'legacy' }, isComplete: false, recordsCount: 2 },
    { course: { id: 'unstarted' }, isComplete: false, recordsCount: 0 },
  ];
  const enrolments = [{ courseId: 'withdrawn', status: 'withdrawn' as const, enrolledAt: new Date('2026-11-15') }];

  assert.equal(selectCurrentCourseProgress(progress, enrolments, [])?.course.id, 'legacy');
  assert.equal(selectCurrentCourseProgress(progress.filter(p => p.course.id !== 'legacy'), enrolments, []), null);
});
