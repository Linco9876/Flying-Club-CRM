import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const source = ts.createSourceFile('reviews.ts', readFileSync(new URL('../src/hooks/useFlightReviews.ts', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true);
let callback;
function visit(node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'updateReview') callback = node.initializer.arguments[0].getText(source);
  ts.forEachChild(node, visit);
}
visit(source);
assert.ok(callback);
function setup({ saveError, emailError } = {}) {
  const calls = [];
  const chain = { update: () => chain, eq: () => chain, select: () => chain, single: async () => ({ data: { id: 'record' }, error: saveError }) };
  const update = runInNewContext(ts.transpile(`(${callback})`), {
    supabase: { from: () => chain }, updatePayload: value => value, mapRecord: value => value,
    sendAcknowledgement: async id => { calls.push(['email', id]); if (emailError) throw emailError; },
    refetch: async () => calls.push(['refresh']), toast: { error: () => calls.push(['warning']) },
  });
  return { update, calls };
}
for (const status of ['completed', 'further_training_required']) {
  test(`${status} requests an acknowledgement email after saving`, async () => {
    const { update, calls } = setup();
    await update('record', { status });
    assert.deepEqual(calls, [['email', 'record'], ['refresh']]);
  });
}
for (const input of [{ status: 'draft' }, { status: 'in_progress' }, { candidateAck: true }]) {
  test(`${JSON.stringify(input)} does not email the candidate`, async () => {
    const { update, calls } = setup(); await update('record', input);
    assert.deepEqual(calls, [['refresh']]);
  });
}
test('failed save never emails', async () => {
  const { update, calls } = setup({ saveError: Error('Save failed') });
  await assert.rejects(update('record', { status: 'completed' })); assert.deepEqual(calls, []);
});
test('email failure preserves saved assessment and offers retry', async () => {
  const { update, calls } = setup({ emailError: Error('Delivery failed') });
  assert.equal((await update('record', { status: 'completed' })).id, 'record');
  assert.deepEqual(calls, [['email', 'record'], ['warning'], ['refresh']]);
});
