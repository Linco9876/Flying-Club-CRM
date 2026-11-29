import test from 'node:test';
import assert from 'node:assert/strict';
import { bookingCancellationNoticeHours } from './bookingCancellationNotice.ts';

const rules = { cancellation_notice_hours: 24, instructor_cancellation_notice_hours: 48, private_cancellation_notice_hours: 6 };
test('instructor and solo bookings use separate notice periods', () => {
  assert.equal(bookingCancellationNoticeHours({ instructorId: 'instructor' }, rules), 48);
  assert.equal(bookingCancellationNoticeHours({}, rules), 6);
});
test('zero notice is preserved and older settings use the legacy fallback', () => {
  assert.equal(bookingCancellationNoticeHours({}, { ...rules, private_cancellation_notice_hours: 0 }), 0);
  assert.equal(bookingCancellationNoticeHours({ instructorId: 'i' }, { cancellation_notice_hours: 12 }), 12);
});
