import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getCourseFlightTestCompletion,
  getCourseLessonCompletionPercentage,
  getCourseCompletionStatus,
} from './courseFlightTestCompletion.ts';

const lessons = [
  { id: 'effects-of-controls' },
  { id: 'circuits' },
  { id: 'flight-test', isFlightTest: true },
  { id: 'optional-post-test-module' },
];

test('a submitted flight-test pass satisfies every lesson up to the test', () => {
  const result = getCourseFlightTestCompletion(
    lessons,
    [{ lessonId: 'flight-test', status: 'submitted' as const, flightReviewResult: 'pass' as const }],
    record => record.lessonId,
  );

  assert.equal(result.completedByFlightTest, true);
  assert.equal(result.passedFlightTestLessonIndex, 2);
  assert.deepEqual(
    [...result.inferredPassedLessonIds],
    ['effects-of-controls', 'circuits', 'flight-test'],
  );
  assert.equal(result.inferredPassedLessonIds.has('optional-post-test-module'), false);
});

test('Daniel-style criteria completion cannot bypass an outstanding cross-country flight test', () => {
  const result = getCourseCompletionStatus(lessons, false, true, 88);
  assert.equal(result.isComplete, false);
  assert.equal(result.awaitingFlightTest, true);
  assert.equal(result.percentage, 88);
  assert.equal(getCourseCompletionStatus(lessons, false, true, 100).percentage, 99);
});

test('all required tests must pass; an ordinary or failed test attempt does not suffice', () => {
  const multipleTests = [{ id: 'first', isFlightTest: true }, { id: 'final', isFlightTest: true }];
  const result = getCourseFlightTestCompletion(multipleTests, [
    { lessonId: 'first', status: 'submitted' as const, flightReviewResult: 'fail' as const },
    { lessonId: 'final', status: 'submitted' as const, flightReviewResult: 'pass' as const },
  ], record => record.lessonId);
  assert.equal(result.completedByFlightTest, false);
  assert.equal(result.inferredPassedLessonIds.has('first'), false);
});

test('courses without flight tests retain configured completion; passed tests complete their course', () => {
  assert.equal(getCourseCompletionStatus([{ id: 'lesson' }], false, true, 100).isComplete, true);
  assert.equal(getCourseCompletionStatus(lessons, true, false, 40).isComplete, true);
  assert.equal(getCourseCompletionStatus(lessons, true, false, 40).percentage, 100);
});

test('draft and failed flight tests do not complete the course', () => {
  for (const record of [
    { lessonId: 'flight-test', status: 'draft' as const, flightReviewResult: 'pass' as const },
    { lessonId: 'flight-test', status: 'locked' as const, flightReviewResult: 'fail' as const },
  ]) {
    const result = getCourseFlightTestCompletion(lessons, [record], item => item.lessonId);
    assert.equal(result.completedByFlightTest, false);
    assert.equal(result.inferredPassedLessonIds.size, 0);
  }
});

test('a pass on an ordinary lesson cannot be mistaken for a flight-test pass', () => {
  const result = getCourseFlightTestCompletion(
    lessons,
    [{ lessonId: 'circuits', status: 'locked' as const, flightReviewResult: 'pass' as const }],
    record => record.lessonId,
  );

  assert.equal(result.completedByFlightTest, false);
});

test('a passed flight test always makes course progress 100 percent', () => {
  assert.equal(getCourseLessonCompletionPercentage(2, 18, true), 100);
  assert.equal(getCourseLessonCompletionPercentage(9, 18, false), 50);
  assert.equal(getCourseLessonCompletionPercentage(0, 0, false), 0);
});
