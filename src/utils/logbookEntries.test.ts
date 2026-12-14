import assert from 'node:assert/strict';
import test from 'node:test';
import {
  summariseLoggedFlying,
  buildLogbookLessonDestination,
  calculateLogbookRoleHours,
  toLogbookDateKey,
} from './logbookEntries.ts';

test('an instructed flight is PIC for the instructor and dual for the student', () => {
  const flight = {
    student_id: 'student-1',
    instructor_id: 'instructor-1',
    flight_duration: 1.3,
    dual_time: 1.3,
    solo_time: 0,
  };

  assert.deepEqual(calculateLogbookRoleHours(flight, 'instructor-1'), {
    dualHours: 0,
    picHours: 1.3,
  });
  assert.deepEqual(calculateLogbookRoleHours(flight, 'student-1'), {
    dualHours: 1.3,
    picHours: 0,
  });
});

test('an uninstructed flight is PIC for the student', () => {
  assert.deepEqual(calculateLogbookRoleHours({
    student_id: 'student-1',
    flight_duration: 0,
    dual_time: 0,
    solo_time: 1.1,
  }, 'student-1'), {
    dualHours: 0,
    picHours: 1.1,
  });
});

test('a mixed training flight splits the student dual and PIC time without crediting the instructor for the solo portion', () => {
  const flight = {
    student_id: 'student-1',
    instructor_id: 'instructor-1',
    flight_duration: 1.2,
    dual_time: 0.8,
    solo_time: 0.4,
  };

  assert.deepEqual(calculateLogbookRoleHours(flight, 'student-1'), {
    dualHours: 0.8,
    picHours: 0.4,
  });
  assert.deepEqual(calculateLogbookRoleHours(flight, 'instructor-1'), {
    dualHours: 0,
    picHours: 0.8,
  });
});

test('lesson links carry the course, lesson and exact record destination', () => {
  assert.equal(
    buildLogbookLessonDestination({
      studentId: 'student-1',
      courseId: 'course-1',
      lessonId: 'lesson-1',
      trainingRecordId: 'record-1',
    }),
    '/students/student-1?tab=training&subtab=training&recordId=record-1&courseId=course-1&lessonId=lesson-1',
  );
  assert.equal(buildLogbookLessonDestination({ studentId: 'student-1' }), null);
});

test('calendar date links use the viewer local date', () => {
  const date = new Date(2026, 7, 7, 15, 30, 0);
  assert.equal(toLogbookDateKey(date.toISOString()), '2026-08-07');
});

test('profile activity counts instructor PIC, personal dual/solo and external entries without lesson records', () => {
  const summary = summariseLoggedFlying([
    { student_id: 'student', instructor_id: 'me', flight_duration: 1.4, dual_time: 0.9, solo_time: 0.5, start_time: '2026-11-01' },
    { student_id: 'me', instructor_id: 'other', flight_duration: 1, dual_time: 0.6, solo_time: 0.4, start_time: '2026-11-02' },
    { student_id: 'student', instructor_id: 'me', flight_duration: 1, dual_time: 0, solo_time: 1, start_time: '2026-11-12' },
    { student_id: 'unrelated', flight_duration: 10, start_time: '2026-11-13' },
  ], [{ user_id: 'me', flight_date: '2026-11-03', dual_hours: 0, pic_hours: 2 }], 'me');
  assert.equal(summary.flightCount, 3);
  assert.equal(summary.dualHours, 0.6);
  assert.equal(summary.picHours, 3.3);
  assert.equal(summary.totalHours, 3.9);
  assert.equal(summary.lastFlightDate?.toISOString().slice(0,10), '2026-11-03');
});
test('empty personal flight history has no fabricated last flight', () => {
  const summary = summariseLoggedFlying([], [], 'me');
  assert.equal(summary.flightCount, 0);
  assert.equal(summary.lastFlightDate, undefined);
});

test('an external flight check gives the student dual time without a portal instructor ID', () => {
  assert.deepEqual(calculateLogbookRoleHours({
    student_id: 'student', instructor_id: null, external_instructor_name: 'Alex Smith',
    flight_duration: 1.2, dual_time: 1.2, solo_time: 0,
  }, 'student'), { dualHours: 1.2, picHours: 0 });
});
