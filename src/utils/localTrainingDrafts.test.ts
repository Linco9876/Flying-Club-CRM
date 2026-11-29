import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deleteLocalTrainingDraft, deleteLocalTrainingDrafts, deleteDeviceDraftsWithUndo, restoreDeletedDeviceDrafts, findLocalTrainingDrafts } from './localTrainingDrafts.ts';

const storage = (entries: Record<string, string>) => ({
  length: Object.keys(entries).length,
  key: (index: number) => Object.keys(entries)[index] ?? null,
  getItem: (key: string) => entries[key] ?? null,
});
const prefix = 'bfc_training_record_draft_v1:tim:';
test('undo restores exact single and bulk payloads, including metadata and assessment grades', () => {
  for (const count of [1, 3]) {
    const entries = new Map(Array.from({ length: count }, (_, index) => [`${prefix}draft-session:${index}`, JSON.stringify({ form: { criteriaGrades: { a: 'pass' } }, session: { studentId: 'auden' }, futureMetadata: index })]));
    const original = [...entries];
    const device = { getItem: (key: string) => entries.get(key) ?? null, removeItem: (key: string) => { entries.delete(key); }, setItem: (key: string, value: string) => { entries.set(key, value); } };
    const deleted = deleteDeviceDraftsWithUndo(device, 'tim', [...entries.keys()]);
    assert.equal(entries.size, 0);
    assert.equal(deleted.backups.length, count);
    assert.deepEqual(restoreDeletedDeviceDrafts(device, 'tim', deleted.backups), []);
    assert.deepEqual([...entries], original);
  }
});
test('undo does not overwrite newer drafts or cross accounts and retains failed restores for retry', () => {
  const key = `${prefix}draft-session:1`;
  const backups = [{ key, value: 'original' }];
  const entries = new Map([[key, 'newer']]);
  const device = { getItem: (k: string) => entries.get(k) ?? null, setItem: (k: string, value: string) => { entries.set(k, value); } };
  assert.deepEqual(restoreDeletedDeviceDrafts(device, 'tim', backups), backups);
  assert.equal(entries.get(key), 'newer');
  entries.clear();
  assert.deepEqual(restoreDeletedDeviceDrafts(device, 'other', backups), backups);
  assert.equal(entries.size, 0);
  assert.deepEqual(restoreDeletedDeviceDrafts({ ...device, setItem: () => { throw new Error('Quota'); } }, 'tim', backups), backups);
  assert.deepEqual(restoreDeletedDeviceDrafts(device, 'tim', backups), []);
  assert.equal(entries.get(key), 'original');
});
test('drafts remain stored if their undo payload cannot be read; failed deletes are not offered for undo', () => {
  const key = `${prefix}draft-session:1`;
  assert.deepEqual(deleteDeviceDraftsWithUndo({ getItem: () => { throw new Error('Read blocked'); }, removeItem: () => assert.fail('Must retain unreadable draft') }, 'tim', [key]), { backups: [], failed: [key], deleted: [] });
  assert.deepEqual(deleteDeviceDraftsWithUndo({ getItem: () => 'original', removeItem: () => { throw new Error('Delete blocked'); } }, 'tim', [key]), { backups: [], failed: [key], deleted: [] });
});
test('bulk deletion deduplicates selections and reports failures without removing other accounts', () => {
  const first = `${prefix}draft-session:1`;
  const blocked = `${prefix}draft-session:2`;
  const last = `${prefix}draft-session:3`;
  const other = 'bfc_training_record_draft_v1:other:draft-session:1';
  const removed: string[] = [];
  const result = deleteLocalTrainingDrafts({ removeItem: key => {
    if (key === blocked) throw new Error('Storage blocked');
    removed.push(key);
  } }, 'tim', [first, blocked, other, first, last]);
  assert.deepEqual(result, { deleted: [first, last], failed: [blocked, other] });
  assert.deepEqual(removed, [first, last]);
  assert.deepEqual(deleteLocalTrainingDrafts({ removeItem: () => assert.fail('Empty selection must not delete') }, 'tim', []), { deleted: [], failed: [] });
});
test('deletion removes only the selected account device copy and rejects unrelated keys', () => {
  const entries = new Map([
    [`${prefix}draft-session:1`, 'first'],
    [`${prefix}draft-session:2`, 'second'],
    ['bfc_training_record_draft_v1:other:draft-session:1', 'other account'],
    [`${prefix}draft-record:1`, 'portal record copy'],
  ]);
  const device = { removeItem: (key: string) => { entries.delete(key); } };
  deleteLocalTrainingDraft(device, 'tim', `${prefix}draft-session:1`);
  assert.equal(entries.size, 3);
  assert.equal(entries.get(`${prefix}draft-session:2`), 'second');
  for (const key of ['bfc_training_record_draft_v1:other:draft-session:1', `${prefix}draft-record:1`, `${prefix}draft-session:`, 'unrelated']) {
    assert.throws(() => deleteLocalTrainingDraft(device, 'tim', key));
  }
  assert.throws(() => deleteLocalTrainingDraft(device, '', `${prefix}draft-session:2`));
  assert.equal(entries.size, 3);
});
test('storage failures propagate so the UI can retain the draft for another attempt', () => {
  assert.throws(() => deleteLocalTrainingDraft({ removeItem: () => { throw new Error('Storage blocked'); } }, 'tim', `${prefix}draft-session:1`), /Storage blocked/);
});
test('finds legacy pre-flight copies without guessing the student, and isolates accounts', () => {
  const value = JSON.stringify({ form: { flightComments: 'Keep these notes', lessonId: 'lesson' }, step: 'form', savedAt: '2026-09-25T01:00:00Z' });
  const drafts = findLocalTrainingDrafts(storage({
    [`${prefix}draft-session:1`]: value,
    'bfc_training_record_draft_v1:other:draft-session:2': value,
    [`${prefix}flight-id`]: value,
    [`${prefix}draft-record:saved-id`]: value,
    [`${prefix}draft-session:broken`]: '{',
  }), 'tim');
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].studentId, undefined);
  assert.equal(drafts[0].sessionId, 'draft-session:1');
  assert.equal(drafts[0].form.flightComments, 'Keep these notes');
  assert.equal(drafts[0].step, 'form');
});
test('preserves new student metadata and grades, sorts copies and handles malformed data', () => {
  const drafts = findLocalTrainingDrafts(storage({
    [`${prefix}draft-session:old`]: JSON.stringify({ form: {}, savedAt: 'invalid', step: 'bad' }),
    [`${prefix}draft-session:new`]: JSON.stringify({ form: { criteriaGrades: { item: 'pass' } }, session: { studentId: 'auden', studentName: 'Auden', startedAt: '2026-09-25T01:00:00Z' }, savedAt: '2026-09-25T02:00:00Z', proceedWithCarryForward: true }),
    [`${prefix}draft-session:array`]: JSON.stringify({ form: [] }),
  }), 'tim');
  assert.equal(drafts.length, 2);
  assert.equal(drafts[0].studentId, 'auden');
  assert.deepEqual(drafts[0].form.criteriaGrades, { item: 'pass' });
  assert.equal(drafts[0].proceedWithCarryForward, true);
  assert.equal(drafts[1].savedAt, undefined);
  assert.equal(drafts[1].step, 'course');
  assert.deepEqual(findLocalTrainingDrafts(storage({}), ''), []);
});
