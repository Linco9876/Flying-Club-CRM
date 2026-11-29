import assert from 'node:assert/strict';
import test from 'node:test';
import { course, lessons, hourPlans, requirements } from './rpc-conversion-course.mjs';

test('the standard plan completes five training hours before a separately allocated test', () => {
  const minutes = mode => lessons.filter(l => l.mode === mode).reduce((n,l) => n+l.minutes,0);
  assert.equal(minutes('dual'), 240);
  assert.equal(minutes('solo'), 60);
  assert.equal(minutes('test'), 90);
  assert.equal(minutes('ground'), 330);
  assert.equal(lessons.at(-1).mode, 'test');
  assert.equal((minutes('ground')+minutes('dual')+minutes('solo')+minutes('test'))/60, course.estimated_duration_hours);
  assert.equal(hourPlans[0].dual+hourPlans[0].solo,5);
  assert.equal(hourPlans[1].solo,2);
});

test('assessment and source references resolve and the course cannot auto-award credentials', () => {
  const ids = new Set(course.assessment_criteria.map(c => c.id));
  assert.equal(new Set(lessons.map(l => l.code)).size,lessons.length);
  for (const l of lessons) for (const id of l.assessment) assert.ok(ids.has(`rpc-conv-${id}`));
  assert.equal(lessons.at(-1).assessment.length,ids.size);
  for (const r of requirements) assert.ok(course.resources.some(s => s.id === `rpc-conv-${r.source}`));
  assert.equal(course.status,'published');
  assert.equal(course.completion_licence_enabled,false);
  assert.equal(course.completion_endorsement_enabled,false);
});
