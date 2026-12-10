import type { Booking } from '../types';
import type { BrowserCalendarEvent } from './calendar';

export {
  layoutCalendarLanes as layoutSupervisionMarkers,
  type CalendarLaneItem as SupervisionMarkerInput,
  type CalendarLanePlacement as SupervisionMarkerLayout,
} from './calendarTimeLanes.ts';

export const supervisionToCalendarEvent = (
  booking: Booking,
  options: {
    aircraftLabel?: string;
    instructorName?: string;
    supervisorName?: string;
    coverageStart?: Date;
    coverageEnd?: Date;
    portalUrl?: string;
  } = {},
): BrowserCalendarEvent => {
  const aircraft = options.aircraftLabel || 'Aircraft to be advised';
  const instructor = options.instructorName || booking.instructorName || 'Instructor';
  const supervisor = options.supervisorName || booking.supervisingInstructorName || 'Senior instructor';
  const acknowledged = booking.supervisionStatus === 'acknowledged';

  return {
    uid: `supervision-${booking.id}@portal.bendigoflyingclub.com.au`,
    title: `BFC Supervision – ${instructor} – ${aircraft}`,
    description: [
      `Supervising: ${instructor}`,
      `Allocated supervisor: ${supervisor}`,
      `Acknowledgement: ${acknowledged ? 'Acknowledged' : 'Required'}`,
      `Aircraft: ${aircraft}`,
      options.portalUrl ? `Manage supervision: ${options.portalUrl}` : '',
    ].filter(Boolean).join('\n'),
    location: booking.location || 'Bendigo Flying Club',
    start: options.coverageStart || new Date(booking.startTime),
    end: options.coverageEnd || new Date(booking.endTime),
    status: acknowledged ? 'CONFIRMED' : 'TENTATIVE',
  };
};
