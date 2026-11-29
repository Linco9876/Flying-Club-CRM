import assert from 'node:assert/strict';
import test from 'node:test';
import { requiredReviewItemAllowsCompletion } from './flightReviewCompletion.ts';

test('instructor initial issue and upgrade allow unassessed criteria but not further training', () => {
  assert.equal(requiredReviewItemAllowsCompletion('raaus_instructor_initial_issue', 'not_assessed'), true);
  assert.equal(requiredReviewItemAllowsCompletion('raaus_instructor_initial_issue', 'satisfactory'), true);
  assert.equal(requiredReviewItemAllowsCompletion('raaus_instructor_initial_issue', 'further_training'), false);
  assert.equal(requiredReviewItemAllowsCompletion('raaus_instructor_initial_issue', 'not_applicable'), false);
});

test('other review and test types retain required satisfactory criteria', () => {
  for (const type of ['raaus_bfr', 'raaus_rpc_flight_test', 'raaus_cross_country_flight_test', 'raaus_pax_endorsement']) {
    assert.equal(requiredReviewItemAllowsCompletion(type, 'not_assessed'), false);
    assert.equal(requiredReviewItemAllowsCompletion(type, 'satisfactory'), true);
  }
});
