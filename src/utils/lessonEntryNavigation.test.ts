import assert from 'node:assert/strict';
import test from 'node:test';
import { lessonEntryStep } from './lessonEntryNavigation.ts';

const course = { lessons: [
  { id: 'solo-nav' },
  { id: 'xc-test', isFlightTest: true, flightReviewTemplateId: 'xc-template' },
  { id: 'legacy-test', isFlightTest: true },
  { id: 'linked-review', flightReviewTemplateId: 'review-template' },
] };

test('changing from a recommended test to Lesson offers all course lessons', () => {
  for (const id of ['xc-test', 'legacy-test', 'linked-review']) {
    assert.equal(lessonEntryStep(course, id), 'lesson');
  }
  assert.equal(lessonEntryStep(course, 'solo-nav'), 'form');
});

test('missing or removed selections return to the appropriate selector', () => {
  assert.equal(lessonEntryStep(undefined, 'xc-test'), 'course');
  assert.equal(lessonEntryStep(course, ''), 'lesson');
  assert.equal(lessonEntryStep(course, 'removed-lesson'), 'lesson');
});
