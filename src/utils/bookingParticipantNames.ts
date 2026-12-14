import type { Booking } from '../types';

export type BookingParticipantInfo = Pick<Booking, 'studentId' | 'pilotId' | 'instructorId' | 'isGuestBooking' | 'guestName' | 'hirerName' | 'instructorName' | 'externalInstructorName'>;

export function getBookingParticipantNames(
  booking: BookingParticipantInfo,
  users: ReadonlyArray<{ id: string; name?: string }> = [],
) {
  const pilotId = booking.studentId || booking.pilotId;
  const pilotName = booking.isGuestBooking
    ? booking.guestName?.trim() || booking.hirerName?.trim() || 'Guest'
    : booking.hirerName?.trim() || users.find(user => user.id === pilotId)?.name?.trim() || 'Pilot name unavailable';
  const instructorName = booking.externalInstructorName?.trim() || (booking.instructorId
    ? booking.instructorName?.trim() || users.find(user => user.id === booking.instructorId)?.name?.trim() || 'Instructor name unavailable'
    : undefined);
  return { pilotName, instructorName };
}
