import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { getBookingParticipantNames, type BookingParticipantInfo } from '../utils/bookingParticipantNames';

export function useBookingParticipantNames(booking: BookingParticipantInfo & { id: string }, users: ReadonlyArray<{ id: string; name?: string }>, kiosk: boolean) {
  const key = [booking.id, booking.studentId || booking.pilotId, booking.instructorId].join(':');
  const [names, setNames] = useState<{ key: string; hirerName?: string; instructorName?: string }>();
  const needsHirer = !(booking.isGuestBooking && booking.guestName?.trim()) && !booking.hirerName?.trim();
  const needsInstructor = Boolean(booking.instructorId && !booking.instructorName?.trim());

  useEffect(() => {
    if (!kiosk || (!needsHirer && !needsInstructor)) return;
    const controller = new AbortController();
    void supabase.from('calendar_booking_public').select('hirer_name,instructor_name')
      .eq('id', booking.id).abortSignal(controller.signal).maybeSingle()
      .then(({ data }) => {
        if (!data || controller.signal.aborted) return;
        setNames({ key, hirerName: data.hirer_name || undefined, instructorName: data.instructor_name || undefined });
      });
    return () => controller.abort();
  }, [booking.id, key, kiosk, needsHirer, needsInstructor]);

  const matching = names?.key === key ? names : undefined;
  return getBookingParticipantNames({
    ...booking,
    hirerName: booking.hirerName?.trim() || matching?.hirerName,
    instructorName: booking.instructorName?.trim() || matching?.instructorName,
  }, kiosk ? [] : users);
}
