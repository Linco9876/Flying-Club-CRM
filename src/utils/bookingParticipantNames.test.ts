import assert from 'node:assert/strict';
import test from 'node:test';
import { getBookingParticipantNames } from './bookingParticipantNames.ts';

test('kiosk logs identify both people from the authorised booking names when the directory is unavailable', () => {
  const names = getBookingParticipantNames({
    studentId: 'pilot-id', instructorId: 'instructor-id',
    hirerName: 'Sample Pilot', instructorName: 'Sample Instructor',
  });
  assert.deepEqual(names, { pilotName: 'Sample Pilot', instructorName: 'Sample Instructor' });
});

test('clearing an instructor ignores any old display name retained on the booking', () => {
  const names = getBookingParticipantNames({
    studentId: 'pilot-id', instructorId: '', hirerName: 'Sample Pilot', instructorName: 'Former Instructor',
  });
  assert.equal(names.instructorName, undefined);
});

test('guest logs retain the guest name and ordinary logs can use the directory', () => {
  const users = [{ id: 'pilot-id', name: 'Directory Pilot' }];
  assert.equal(getBookingParticipantNames({ studentId: 'pilot-id', isGuestBooking: true, guestName: 'Guest Name' }, users).pilotName, 'Guest Name');
  assert.equal(getBookingParticipantNames({ studentId: 'pilot-id' }, users).pilotName, 'Directory Pilot');
});

test('the booking displays the external instructor by name without a directory entry', () => {
  const booking = { studentId: 'student', hirerName: 'Test Pilot', externalInstructorName: 'Alex Smith' };
  assert.deepEqual(getBookingParticipantNames(booking), { pilotName: 'Test Pilot', instructorName: 'Alex Smith' });
});
