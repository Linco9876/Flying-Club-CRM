import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cancelledReviewDraftIds } from './cancelledReviewDrafts.ts';

test('hides cancelled wrappers while preserving a replacement assessment on the same draft', () => {
  const ids = cancelledReviewDraftIds([
    { source_training_record_id: 'cancelled', status: 'cancelled' },
    { source_training_record_id: 'replacement', status: 'cancelled' },
    { source_training_record_id: 'replacement', status: 'draft' },
    { source_training_record_id: 'active', status: 'in_progress' },
    { source_training_record_id: null, status: 'cancelled' },
  ]);
  assert.deepEqual([...ids], ['cancelled']);
});

test('a later cancellation does not hide a retained assessment and unrelated drafts stay visible', () => {
  assert.equal(cancelledReviewDraftIds([
    { source_training_record_id: 'retained', status: 'completed' },
    { source_training_record_id: 'retained', status: 'cancelled' },
  ]).size, 0);
  assert.equal(cancelledReviewDraftIds([]).size, 0);
});
