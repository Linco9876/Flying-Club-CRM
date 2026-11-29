import assert from 'node:assert/strict';
import test from 'node:test';
import type { TrainingRecord } from '../types';
import { getTrainingRecordInstructorName, getTrainingRecordSubmitterName } from './trainingRecordInstructor.ts';

const users = [{ id: 'david', name: 'David Goode' }, { id: 'lincoln', name: 'Lincoln Cottingham' }];
const record = { instructorId: 'lincoln', bookingInstructorId: 'david', status: 'submitted', auditLog: [] } as unknown as TrainingRecord;

test('booking instructor and record submitter remain separate', () => {
  assert.equal(getTrainingRecordInstructorName(record, users), 'David Goode');
  assert.equal(getTrainingRecordSubmitterName(record, users), 'Lincoln Cottingham');
  assert.equal(record.instructorId, 'lincoln');
});

test('booking attribution takes precedence over imported instructor text', () => {
  assert.equal(getTrainingRecordInstructorName({ ...record, sourceInstructorName: 'Legacy instructor' }, users), 'David Goode');
  assert.equal(getTrainingRecordInstructorName({ ...record, bookingInstructorId: undefined, sourceInstructorName: 'Legacy instructor' }, users), 'Legacy instructor');
});

test('unassigned bookings do not show the submitter as the flight instructor', () => {
  assert.equal(getTrainingRecordInstructorName({ ...record, bookingInstructorId: null }, users), 'No instructor assigned');
});

test('drafts and imports have accurate audit attribution', () => {
  assert.equal(getTrainingRecordSubmitterName({ ...record, status: 'draft' }, users), 'Not submitted');
  assert.equal(getTrainingRecordSubmitterName({ ...record, recordOrigin: 'csv_import', importedBy: 'lincoln' }, users), 'Lincoln Cottingham');
  assert.equal(getTrainingRecordSubmitterName({ ...record, recordOrigin: 'csv_import' }, users), 'Not recorded');
});
