import assert from 'node:assert/strict';
import test from 'node:test';
import {
  summariseLoggedFlying,
  buildLogbookLessonDestination,
  calculateLogbookRoleHours,
  toLogbookDateKey,
} from './logbookEntries.ts';
import {
  buildLogbookRecordComments, logbookCommentLines, type LogbookTrainingRecord, type LogbookReviewRecord,
} from './logbookRecordComments.ts';
import { DEFAULT_LOGBOOK_FILTERS, filterAndSortLogbookEntries } from './logbookFilters.ts';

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

const testFlight = { id: 'flight', student_id: 'student-1', booking_id: 'booking' };
const testLesson: LogbookTrainingRecord = {
  id: 'lesson-record', student_id: testFlight.student_id, booking_id: 'booking', flight_log_id: 'flight',
  course_id: 'course-1', lesson_id: 'lesson-1', training_courses: { title: 'Recreational Pilot Certificate' },
  training_lessons: { name: 'Navigation', is_flight_test: false }, is_flight_review: false,
  flight_review_record_id: null, flight_review_type: null, flight_review_result: null,
};
const testReview: LogbookReviewRecord = {
  id: 'review', candidate_id: testFlight.student_id, booking_id: 'booking', flight_log_id: null,
  source_training_record_id: null, template_title: 'Cross-Country Flight Test',
  review_type: 'raaus_cross_country_flight_test', status: 'completed',
};

test('logbook comments keep the flight note, course, linked test and instructor check in search and CSV', () => {
  const records = buildLogbookRecordComments([testFlight], [testLesson], [testReview, testReview], [{
    id: 'check', candidate_instructor_id: testFlight.student_id, flight_log_id: 'flight', booking_id: 'booking',
    check_type: 'sp_check', status: 'completed', outcome: 'satisfactory',
  }]).flight;
  assert.deepEqual(records.map(record => record.title), ['Navigation', 'Cross-Country Flight Test', 'Instructor Standardisation and Proficiency Check']);
  assert.equal(records[1].destination, '/students/student-1?tab=training&subtab=reviews&reviewId=review');
  assert.equal(logbookCommentLines('Diversion practice', records), [
    'Diversion practice', 'Navigation · Recreational Pilot Certificate', 'Cross-Country Flight Test · Completed',
    'Instructor Standardisation and Proficiency Check · Satisfactory',
  ].join('\n'));
  const entry = { start_time: '2026-12-20T10:00:00', recordComments: records };
  assert.deepEqual(filterAndSortLogbookEntries([entry], { ...DEFAULT_LOGBOOK_FILTERS, search: 'cross-country flight test' }), [entry]);
});

test('an exact flight and pilot take precedence over a shared booking on linked records', () => {
  const records = buildLogbookRecordComments([testFlight], [
    { ...testLesson, flight_log_id: 'other-flight' },
    { ...testLesson, id: 'different-student', flight_log_id: null, student_id: 'other-student' },
  ], [
    { ...testReview, flight_log_id: 'other-flight' },
    { ...testReview, id: 'different-candidate', candidate_id: 'other-student' },
  ], []).flight;
  assert.deepEqual(records, []);
});

test('a legacy review linked through training appears once and preserves its course', () => {
  const legacyRecord = { ...testLesson, is_flight_review: true, flight_review_record_id: 'review', flight_review_type: 'Legacy Test', flight_review_result: 'pass' };
  const review = { ...testReview, flight_log_id: null, booking_id: null, source_training_record_id: legacyRecord.id };
  const attached = buildLogbookRecordComments([testFlight], [legacyRecord], [review], []).flight;
  assert.equal(attached.length, 1);
  assert.equal(attached[0].detail, 'Recreational Pilot Certificate · Completed');
  const legacyOnly = buildLogbookRecordComments([testFlight], [legacyRecord], [], []).flight;
  assert.equal(legacyOnly[0].title, 'Legacy Test');
  assert.match(legacyOnly[0].detail || '', /Passed/);
});

test('a review linked to an ordinary lesson keeps both comments', () => {
  const review = { ...testReview, source_training_record_id: testLesson.id };
  const records = buildLogbookRecordComments([testFlight], [testLesson], [review], []).flight;
  assert.deepEqual(records.map(record => record.title), ['Navigation', 'Cross-Country Flight Test']);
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
