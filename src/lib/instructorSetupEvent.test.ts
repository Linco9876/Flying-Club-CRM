import assert from 'node:assert/strict';
import test from 'node:test';
import { hasNewInstructorRole } from './instructorSetupEvent.ts';

test('new instructor titles and promotions open setup', () => {
  for (const role of ['instructor', 'senior_instructor', 'cfi', 'dcfi']) {
    assert.equal(hasNewInstructorRole(['pilot'], ['pilot', role]), true);
  }
  assert.equal(hasNewInstructorRole(['instructor'], ['instructor', 'senior_instructor']), true);
});

test('unchanged roles, non-instructor roles and removal do not reopen setup', () => {
  assert.equal(hasNewInstructorRole(['instructor'], ['instructor']), false);
  assert.equal(hasNewInstructorRole(['pilot'], ['pilot', 'admin']), false);
  assert.equal(hasNewInstructorRole(['pilot', 'instructor'], ['pilot']), false);
});
