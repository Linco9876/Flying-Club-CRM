import type { TrainingRecord } from '../types';

export const getTrainingRecordInstructorName = (
  record: TrainingRecord,
  users: { id: string; name: string }[],
): string => {
  if (record.bookingInstructorId !== undefined) {
    return record.bookingInstructorId
      ? users.find(user => user.id === record.bookingInstructorId)?.name || 'Unknown instructor'
      : 'No instructor assigned';
  }
  return record.sourceInstructorName
    || users.find(user => user.id === record.instructorId)?.name
    || 'Unknown instructor';
};

export const getTrainingRecordSubmitterName = (
  record: TrainingRecord,
  users: { id: string; name: string }[],
): string => {
  if (record.status === 'draft') return 'Not submitted';
  const submission = [...record.auditLog].reverse().find(entry => entry.action === 'submitted');
  if (submission) return submission.userName || users.find(user => user.id === submission.userId)?.name || 'Unknown';
  const id = record.recordOrigin === 'csv_import' ? record.importedBy : record.instructorId;
  return users.find(user => user.id === id)?.name || 'Not recorded';
};
