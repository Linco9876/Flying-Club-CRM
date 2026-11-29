import assert from 'node:assert/strict';
import test from 'node:test';
import { trainingRecordLogFields, trainingLogTable, trainingLogLinkColumn } from './groundTrainingRecords.ts';

const session = { id: 'ground-1', start_time: '2026-09-13T00:00:00Z', end_time: '2026-09-13T00:40:00Z', dual_time: 0, solo_time: 0 };
test('ground attachment records actual minutes without adding flight experience', () => {
  const fields = trainingRecordLogFields({ ...session, log_kind: 'ground', dual_time: 1, solo_time: 1 });
  assert.deepEqual(fields, { flightLogId: undefined, groundSessionLogId: 'ground-1', groundTimeMin: 40, dualTimeMin: 0, soloTimeMin: 0 });
  assert.equal(trainingLogTable('ground'), 'ground_session_logs');
  assert.equal(trainingLogLinkColumn('ground'), 'ground_session_log_id');
});
test('existing flight queues retain their link and dual/solo time', () => {
  assert.deepEqual(trainingRecordLogFields({ ...session, dual_time: 1.2, solo_time: 0.5 }), {
    flightLogId: 'ground-1', groundSessionLogId: undefined, groundTimeMin: 0, dualTimeMin: 72, soloTimeMin: 30,
  });
  assert.equal(trainingLogTable(), 'flight_logs');
  assert.equal(trainingLogLinkColumn(), 'flight_log_id');
});
