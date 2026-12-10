import assert from 'node:assert/strict';
import test from 'node:test';
import type { Booking } from '../types/index.ts';
import { getCalendarBookingLanes } from './calendarBookingLanes.ts';

const at = (hour: number) => new Date(2026, 11, 10, hour);
const booking = (id: string, start: number, end: number, fields: Partial<Booking> = {}): Booking => ({
  id, startTime: at(start), endTime: at(end), status: 'confirmed', paymentType: '', ...fields,
});
const active = booking('active', 9, 11);
const waiting = booking('waiting', 9, 11, { hasConflict: true });
const cancelled = booking('cancelled', 9, 11, { status: 'cancelled' });
const getLanes = (bookings: Booking[], kiosk = false) => getCalendarBookingLanes(
  bookings, { startTime: at(6), endTime: at(20) }, kiosk,
);

test('a cancelled booking sits at the right edge of an active booking in either calendar', () => {
  for (const kiosk of [false, true]) {
    const lanes = getLanes([active, cancelled], kiosk);
    assert.equal(lanes.get('active')?.width, '80%');
    assert.equal(lanes.get('active')?.justifySelf, 'start');
    assert.equal(lanes.get('cancelled')?.width, '80%');
    assert.equal(lanes.get('cancelled')?.justifySelf, 'end');
    assert.equal(lanes.get('cancelled')?.marginRight, undefined);
  }
});

test('a waitlist leaves a clickable cancellation strip and retains its own space', () => {
  for (const [kiosk, activeWidth, waitingWidth] of [[false, '60%', '20%'], [true, '40%', '40%']] as const) {
    const lanes = getLanes([active, waiting, cancelled], kiosk);
    assert.equal(lanes.get('active')?.width, activeWidth);
    assert.equal(lanes.get('waiting')?.width, waitingWidth);
    assert.equal(lanes.get('waiting')?.marginRight, '20%');
  }
  assert.equal(getLanes([active, waiting]).get('waiting')?.marginRight, undefined);
  assert.equal(getLanes([active, waiting], true).get('waiting')?.width, '50%');
});

test('overlapping cancelled records have distinct strips, including deleted occurrences', () => {
  const deleted = booking('deleted', 10, 12, { deletedAt: at(8), hasConflict: true });
  const later = booking('later', 12, 13, { status: 'cancelled' });
  const lanes = getLanes([deleted, later, cancelled]);
  assert.equal(lanes.get('cancelled')?.justifySelf, 'end');
  assert.equal(lanes.get('deleted')?.marginRight, '10%');
  assert.match(lanes.get('cancelled')?.['--calendar-cancellation-clip'] || '', /^inset\(/);
  assert.equal(lanes.get('later')?.marginRight, undefined);
  assert.equal(lanes.get('later')?.['--calendar-cancellation-clip'], undefined);
});

test('a cancellation outside the visible hours cannot change a waitlisted booking width', () => {
  const next = booking('later', 20, 22, { status: 'cancelled' });
  const atClose = booking('wait-at-close', 19, 22, { hasConflict: true });
  const lanes = getLanes([next, atClose], true);
  assert.equal(lanes.has('later'), false);
  assert.equal(lanes.get('wait-at-close')?.width, '80%');
  assert.equal(lanes.get('wait-at-close')?.marginRight, undefined);
});
