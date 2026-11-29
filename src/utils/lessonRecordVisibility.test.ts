import assert from 'node:assert/strict';
import test from 'node:test';
import { isLessonRecord } from './lessonRecordVisibility.ts';
test('converted BFR source rows stay out of lesson lists', () => {
  assert.equal(isLessonRecord({isFlightReview: true, flightReviewRecordId: 'review', lessonId: null}), false);
});
test('course flight tests and ordinary lessons remain visible', () => {
  assert.equal(isLessonRecord({isFlightReview: true, flightReviewRecordId: 'review', lessonId: 'flight-test-lesson'}), true);
  assert.equal(isLessonRecord({isFlightReview: false, lessonId: 'lesson'}), true);
  assert.equal(isLessonRecord({}), true);
});
test('legacy reviews without a replacement record are not hidden', () => {
  assert.equal(isLessonRecord({isFlightReview: true}), true);
});
