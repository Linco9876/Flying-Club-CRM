import type { Booking } from '../types';
import { clipCalendarPeriod } from './calendarDayWindow.ts';
import { layoutCalendarLanes, type CalendarLaneItem, type CalendarLanePlacement } from './calendarTimeLanes.ts';

interface BookingLaneStyle {
  width: string;
  justifySelf: 'start' | 'end';
  marginRight?: string;
  '--calendar-cancellation-clip'?: string;
}

const cancellationStrip = 20;

export const isCancelledBooking = (booking: Booking) =>
  booking.status === 'cancelled' || Boolean(booking.deletedAt);

const overlaps = (left: CalendarLaneItem<Booking>, right: CalendarLaneItem<Booking>) =>
  left.start < right.end && right.start < left.end;

export function getCalendarBookingLanes(bookings: Booking[], window: { startTime: Date; endTime: Date }, kiosk: boolean) {
  const visible = bookings.flatMap(item => {
    const period = clipCalendarPeriod({ startTime: new Date(item.startTime), endTime: new Date(item.endTime) }, window);
    return period ? [{ item, start: period.startTime, end: period.endTime }] : [];
  });
  const cancelled = visible.filter(({ item }) => isCancelledBooking(item));
  const current = visible.filter(({ item }) => !isCancelledBooking(item));
  const waitlistByCancellation = current.filter(entry => entry.item.hasConflict && cancelled.some(earlier => overlaps(entry, earlier)));
  const styles = new Map<string, BookingLaneStyle>();

  for (const entry of current) {
    const waiting = Boolean(entry.item.hasConflict);
    const pair = kiosk && current.some(other => Boolean(other.item.hasConflict) !== waiting && overlaps(entry, other));
    // The right edge stays available to cancelled cards, even when a waitlist is present.
    const sharesCancellationStrip = waitlistByCancellation.some(other => overlaps(entry, other));
    const regularWidth = sharesCancellationStrip ? 60 : 80;
    const width = pair ? (sharesCancellationStrip ? 40 : 50) : waiting && !kiosk ? 20 : regularWidth;
    styles.set(entry.item.id, {
      width: `${width}%`,
      justifySelf: waiting ? 'end' : 'start',
      marginRight: waiting && sharesCancellationStrip ? `${cancellationStrip}%` : undefined,
    });
  }

  const groups: { end: Date; items: CalendarLanePlacement<Booking>[] }[] = [];
  for (const entry of layoutCalendarLanes(cancelled)) {
    const group = groups.at(-1);
    if (!group || group.end <= entry.start) {
      groups.push({ end: entry.end, items: [entry] });
    } else {
      if (entry.end > group.end) group.end = entry.end;
      group.items.push(entry);
    }
  }

  for (const group of groups) {
    const laneCount = 1 + Math.max(...group.items.map(item => item.lane));
    const stripWidth = cancellationStrip / laneCount;
    for (const { item, lane } of group.items) {
      const inset = lane * stripWidth;
      const width = 80 - inset;
      styles.set(item.id, {
        width: `${width}%`,
        justifySelf: 'end',
        marginRight: inset ? `${inset}%` : undefined,
        // Each overlapping cancellation gets a separate clickable edge before hover.
        '--calendar-cancellation-clip': laneCount > 1 ? `inset(0 0 0 ${100 - stripWidth / width * 100}%)` : undefined,
      });
    }
  }

  return styles;
}
