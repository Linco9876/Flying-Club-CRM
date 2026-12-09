import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ReportAircraft, ReportBooking, ReportFlightLog } from '../hooks/useReportsData';
import { calculateAircraftStatistics } from './aircraftStatistics.ts';
import { isInReportDateRange, reportDateBounds, reportDateRanges } from './reportDateRanges.ts';
import { PRIVATE_AIRCRAFT_ID } from './privateAircraft.ts';

test('quick ranges use Bendigo calendar dates and Australian financial years', () => {
  assert.deepEqual(reportDateRanges(new Date('2026-12-07T13:05:00Z')).map(({ start, end }) => [start, end]), [
    ['2026-12-01', '2026-12-31'], ['2026-12-02', '2026-12-08'], ['2026-11-09', '2026-12-08'], ['2026-11-01', '2026-11-30'],
    ['2026-07-01', '2027-06-30'], ['2025-07-01', '2026-06-30'],
  ]);
  assert.equal(reportDateRanges(new Date('2027-01-03T00:00:00Z')).find(range => range.label === 'Last month')?.start, '2026-12-01');
  assert.equal(reportDateRanges(new Date('2027-06-30T13:59:59Z')).find(range => range.label === 'This financial year')?.start, '2026-07-01');
  assert.equal(reportDateRanges(new Date('2027-06-30T14:00:00Z')).find(range => range.label === 'This financial year')?.start, '2027-07-01');
  assert.deepEqual(reportDateRanges(new Date('2028-01-31T13:00:00Z'))[0], {
    label: 'This month', start: '2028-02-01', end: '2028-02-29',
  });
});

test('report filters include the whole first and last Bendigo days', () => {
  const range = { start: '2026-12-01', end: '2026-12-31' };
  assert.equal(isInReportDateRange('2026-11-30T12:59:59.999Z', range), false);
  assert.equal(isInReportDateRange('2026-11-30T13:00:00Z', range), true);
  assert.equal(isInReportDateRange('2026-12-31T12:59:59.999Z', range), true);
  assert.equal(isInReportDateRange('2026-12-31T13:00:00Z', range), false);
});

test('report requests use inclusive Bendigo dates across daylight saving and allow open ranges', () => {
  assert.deepEqual(reportDateBounds({ start: '2026-10-04', end: '2026-10-04' }), {
    start: '2026-10-03T14:00:00.000Z',
    end: '2026-10-04T13:00:00.000Z',
  });
  assert.deepEqual(reportDateBounds({ start: '', end: '2026-12-31' }), {
    start: undefined,
    end: '2026-12-31T13:00:00.000Z',
  });
  assert.throws(() => reportDateBounds({ start: '2026-12-31', end: '2026-12-01' }), /end date/);
});

test('one private aircraft row combines matching flights and bookings across registrations', () => {
  const club: ReportAircraft = { id: 'club', registration: 'VH-CLB', make: 'Piper', model: 'Archer', status: 'serviceable', total_hours: 500 };
  const aircraft = [club, { ...club, id: PRIVATE_AIRCRAFT_ID, registration: 'Private aircraft' }];
  const booking: ReportBooking = {
    id: 'private-booking', aircraft_id: PRIVATE_AIRCRAFT_ID, student_id: 'pilot', instructor_id: 'instructor',
    start_time: '2026-11-30T13:00:00Z', end_time: '2026-11-30T14:30:00Z', status: 'confirmed',
    flight_logged: true, booking_kind: 'flight',
  };
  const log = {
    ...booking, id: 'private-log', booking_id: booking.id, private_aircraft_registration: 'VH-ABC',
    flight_duration: 1.2, dual_time: 1.2, solo_time: 0, landings: 3, takeoffs: 3,
  };
  const bookings: ReportBooking[] = [booking, { ...booking, id: 'second', flight_logged: false },
    { ...booking, id: 'ground', booking_kind: 'ground' }];
  const logs: (ReportFlightLog & { private_aircraft_registration: string })[] = [
    log,
    { ...log, id: 'second-log', booking_id: 'second', private_aircraft_registration: 'VH-XYZ', flight_duration: 0.8, dual_time: 0.8, landings: 1, takeoffs: 1 },
    { ...log, id: 'following-day', booking_id: undefined, start_time: '2026-12-01T13:00:00Z' },
    { ...log, id: 'different-pilot', booking_id: undefined, student_id: 'other' },
  ];
  const stats = calculateAircraftStatistics(aircraft, bookings, logs, { start: '2026-12-01', end: '2026-12-01' }, 'instructor', 'pilot');

  assert.equal(stats.length, 2);
  assert.deepEqual(stats.find(row => row.status === 'private'), {
    id: PRIVATE_AIRCRAFT_ID, registration: 'Private aircraft', makeModel: '', status: 'private',
    totalHours: 2, dualHours: 2, soloHours: 0, totalLandings: 4, totalTakeoffs: 4, totalBookings: 2, completedFlights: 2,
  });
  assert.equal(calculateAircraftStatistics(aircraft, bookings, logs, { start: '', end: '' }, 'another-instructor', '').length, 1);
});
