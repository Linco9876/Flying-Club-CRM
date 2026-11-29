import test from 'node:test';
import assert from 'node:assert/strict';
import { linkedTestCommentSections } from './linkedTestPresentation.ts';

test('linked tests use original comments, findings and follow-up without stale duplicate lesson notes', () => {
  for (const continued of [false, true]) {
    const sections = linkedTestCommentSections({ comments: 'Stale copy', flightReviewNotes: 'Stale findings', reviewDetails: { status: 'further_training_required', continued, flightComments: 'Flight debrief', findings: 'Assessment findings', followUp: 'Remaining work' } });
    assert.deepEqual(sections.map(section => section.text), ['Flight debrief', 'Assessment findings', 'Remaining work']);
  }
});
test('empty debrief does not hide findings and historical records retain their available comments', () => {
  assert.deepEqual(linkedTestCommentSections({ comments: '', reviewDetails: { status: 'completed', continued: false, flightComments: '', findings: 'Passed', followUp: '' } }).map(section => section.text), ['Passed']);
  assert.deepEqual(linkedTestCommentSections({ comments: 'Legacy notes', flightReviewNotes: 'Legacy notes' }).map(section => section.text), ['Legacy notes']);
});
