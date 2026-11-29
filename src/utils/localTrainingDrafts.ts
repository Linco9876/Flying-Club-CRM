export interface LocalTrainingDraft {
  key: string;
  sessionId: string;
  savedAt?: string;
  studentId?: string;
  studentName?: string;
  startedAt?: string;
  form: Record<string, unknown>;
  step: 'course' | 'lesson' | 'form';
  proceedWithCarryForward: boolean;
}

/** Remove only a pre-flight device copy belonging to the signed-in instructor. */
export function deleteLocalTrainingDraft(storage: Pick<Storage, 'removeItem'>, userId: string, key: string): void {
  const prefix = `bfc_training_record_draft_v1:${userId}:draft-session:`;
  if (!userId || !key.startsWith(prefix) || key.length === prefix.length) {
    throw new Error('This device draft does not belong to the current account.');
  }
  storage.removeItem(key);
}

export function deleteLocalTrainingDrafts(storage: Pick<Storage, 'removeItem'>, userId: string, keys: string[]) {
  const deleted: string[] = [];
  const failed: string[] = [];
  for (const key of new Set(keys)) {
    try {
      deleteLocalTrainingDraft(storage, userId, key);
      deleted.push(key);
    } catch {
      failed.push(key);
    }
  }
  return { deleted, failed };
}

export interface DeletedDeviceDraft { key: string; value: string }

/** Keep the exact stored payload so undo preserves metadata from every draft version. */
export function deleteDeviceDraftsWithUndo(storage: Pick<Storage, 'getItem' | 'removeItem'>, userId: string, keys: string[]) {
  const backups: DeletedDeviceDraft[] = [];
  const failed: string[] = [];
  for (const key of new Set(keys)) {
    try {
      const value = storage.getItem(key);
      deleteLocalTrainingDraft(storage, userId, key);
      if (value !== null) backups.push({ key, value });
    } catch { failed.push(key); }
  }
  return { backups, failed, deleted: [...new Set(keys)].filter(key => !failed.includes(key)) };
}

export function restoreDeletedDeviceDrafts(storage: Pick<Storage, 'getItem' | 'setItem'>, userId: string, backups: DeletedDeviceDraft[]) {
  const failed: DeletedDeviceDraft[] = [];
  for (const backup of backups) {
    try {
      // Reuse account/key validation without removing any stored data.
      deleteLocalTrainingDraft({ removeItem: () => {} }, userId, backup.key);
      const existing = storage.getItem(backup.key);
      if (existing !== null && existing !== backup.value) throw new Error('A newer draft exists');
      if (existing === null) storage.setItem(backup.key, backup.value);
    } catch { failed.push(backup); }
  }
  return failed;
}

/** Older pre-flight copies have no student metadata; the user must choose one. */
export function findLocalTrainingDrafts(storage: Pick<Storage, 'length' | 'key' | 'getItem'>, userId: string): LocalTrainingDraft[] {
  if (!userId) return [];
  const prefix = `bfc_training_record_draft_v1:${userId}:draft-session:`;
  const drafts: LocalTrainingDraft[] = [];
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (!key?.startsWith(prefix)) continue;
    try {
      const value = JSON.parse(storage.getItem(key) || 'null');
      if (!value?.form || typeof value.form !== 'object' || Array.isArray(value.form)) continue;
      const date = (v: unknown) => typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : undefined;
      drafts.push({
        key, sessionId: key.slice(`bfc_training_record_draft_v1:${userId}:`.length),
        savedAt: date(value.savedAt), startedAt: date(value.session?.startedAt),
        studentId: typeof value.session?.studentId === 'string' ? value.session.studentId : undefined,
        studentName: typeof value.session?.studentName === 'string' ? value.session.studentName : undefined,
        form: value.form,
        step: ['course', 'lesson', 'form'].includes(value.step) ? value.step : 'course',
        proceedWithCarryForward: value.proceedWithCarryForward === true,
      });
    } catch { /* A damaged copy must not hide the other drafts. */ }
  }
  return drafts.sort((a, b) => (b.savedAt || '').localeCompare(a.savedAt || ''));
}
