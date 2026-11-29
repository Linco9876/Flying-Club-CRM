import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRecordPages, loadRelatedRecordRows, loadBatchedQuery, loadPagedQuery } from './trainingRecordQueries.ts';

test('loads more than the server row limit without dropping records', async () => {
  const source = Array.from({ length: 1251 }, (_, id) => ({ id }));
  const rows = await loadRecordPages(async (from, to) => ({ data: source.slice(from, to + 1), error: null }));
  assert.deepEqual(rows, source);
});

test('bounds ID requests and paginates many assessments per record', async () => {
  const ids = Array.from({ length: 650 }, (_, i) => `record-${i}`);
  const source = ids.flatMap(id => Array.from({ length: 12 }, (_, item) => ({ id, item })));
  const rows = await loadRelatedRecordRows([...ids, ids[0]], async (batch, from, to) => {
    assert.ok(batch.length <= 100);
    return { data: source.filter(row => batch.includes(row.id)).slice(from, to + 1), error: null };
  });
  assert.deepEqual(rows, source);
});

test('empty IDs make no requests and failures are not presented as partial success', async () => {
  assert.deepEqual(await loadRelatedRecordRows([], () => { throw new Error('unexpected request'); }), []);
  const failure = new Error('database unavailable');
  await assert.rejects(loadRecordPages(async () => ({ data: null, error: failure })), failure);
});

test('response wrappers preserve database errors and discard partial batches', async () => {
  const error = { message: 'Permission denied', code: '42501' };
  let calls = 0;
  const result = await loadBatchedQuery(Array.from({ length: 101 }, (_, i) => String(i)), async (ids) => {
    calls++;
    return calls === 1 ? { data: ids, error: null } : { data: null, error };
  });
  assert.equal(result.error, error);
  assert.equal(result.data, null);
  assert.equal(calls, 2);
  const pageResult = await loadPagedQuery(async () => ({ data: null, error }));
  assert.equal(pageResult.error, error);
  assert.equal(pageResult.data, null);
});
