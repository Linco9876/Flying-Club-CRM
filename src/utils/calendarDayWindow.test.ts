import assert from 'node:assert/strict';
import test from 'node:test';
import { calendarAvailability, calendarDayWindow, clipCalendarPeriod, getCalendarGridPosition } from './calendarDayWindow.ts';

const day = new Date(2026, 11, 7);
const at = (hour: number, minute = 0) => new Date(2026, 11, 7, hour, minute);
const period = (from: Date, to: Date) => ({ startTime: from, endTime: to });

test('timeline cards outside opening hours only appear when their hours are displayed', () => {
  const early = period(at(4), at(5));
  assert.equal(getCalendarGridPosition(early, day, 6, 20, 15), null);
  assert.deepEqual(getCalendarGridPosition(early, day, 0, 24, 15), {
    gridRowStart: 17, gridRowEnd: 21, startOffset: 0, clipped: false,
  });
  assert.equal(getCalendarGridPosition(period(at(20), at(21)), day, 6, 20, 15), null);
});

test('partly visible and overnight cards stay within the corresponding day grid', () => {
  assert.deepEqual(getCalendarGridPosition(period(at(5, 30), at(6, 45)), day, 6, 20, 15), {
    gridRowStart: 1, gridRowEnd: 4, startOffset: 0, clipped: true,
  });
  const overnight = period(at(23, 30), at(24, 30));
  assert.deepEqual(getCalendarGridPosition(overnight, day, 0, 24, 15), {
    gridRowStart: 95, gridRowEnd: 97, startOffset: 0, clipped: true,
  });
  const tomorrow = calendarDayWindow(at(24), 0, 24);
  assert.deepEqual(clipCalendarPeriod(overnight, tomorrow), period(at(24), at(24, 30)));
  assert.equal(clipCalendarPeriod(period(at(23), at(24)), tomorrow), null);
});

test('availability counts the union of bookings and downtime within opening hours', () => {
  const window = calendarDayWindow(day, 6, 20);
  assert.equal(calendarAvailability([period(at(5), at(14)), period(at(8), at(15))], window), 'available');
  assert.equal(calendarAvailability([period(at(6), at(14)), period(at(13), at(17))], window), 'limited');
  assert.equal(calendarAvailability([period(at(6), at(14)), period(at(14), at(21))], window), 'unavailable');
  assert.equal(calendarAvailability([period(at(21), at(22))], window), 'available');
});
