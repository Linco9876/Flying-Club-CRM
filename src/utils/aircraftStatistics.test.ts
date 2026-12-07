import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ReportAircraft, ReportBooking, ReportFlightLog } from '../hooks/useReportsData';
import { aircraftDateRanges, calculateAircraftStatistics } from './aircraftStatistics.ts';
import { PRIVATE_AIRCRAFT_ID } from './privateAircraft.ts';

test('quick ranges use Bendigo calendar dates and Australian financial years', () => {
  assert.deepEqual(aircraftDateRanges(new Date('2026-12-07T13:05:00Z')).map(({ start, end }) => [start, end]), [
    ['2026-12-02', '2026-12-08'], ['2026-11-09', '2026-12-08'], ['2026-11-01', '2026-11-30'],
    ['2026-07-01', '2027-06-30'], ['2025-07-01', '2026-06-30'],
  ]);
  assert.equal(aircraftDateRanges(new Date('2027-01-03T00:00:00Z'))[2].start, '2026-12-01');
  assert.equal(aircraftDateRanges(new Date('2027-06-30T13:59:59Z'))[3].start, '2026-07-01');
  assert.equal(aircraftDateRanges(new Date('2027-06-30T14:00:00Z'))[3].start, '2027-07-01');
});

test('private stats use actual registrations, logged hours and the same filters as club aircraft', () => {
  const club: ReportAircraft = { id: 'club', registration: 'VH-CLB', make: 'Piper', model: 'Archer', status: 'serviceable', total_hours: 500 };
  const aircraft = [club, { ...club, id: PRIVATE_AIRCRAFT_ID, registration: 'Private aircraft' }];
  const booking: ReportBooking = {
    id: 'private-booking', aircraft_id: PRIVATE_AIRCRAFT_ID, student_id: 'pilot', instructor_id: 'instructor',
    start_time: '2026-11-30T13:00:00Z', end_time: '2026-11-30T14:30:00Z', status: 'confirmed',
    flight_logged: true, booking_kind: 'flight',
  };
  const log: ReportFlightLog = {
    ...booking, id: 'private-log', booking_id: booking.id, private_aircraft_registration: ' vh-abc ',
    private_aircraft_type: 'Cessna 172', flight_duration: 1.2, dual_time: 1.2, solo_time: 0, landings: 3, takeoffs: 3,
  };
  const bookings = [booking, { ...booking, id: 'second', private_aircraft_registration: 'VHABC', flight_logged: false },
    { ...booking, id: 'ground', private_aircraft_registration: 'VH-ABC', booking_kind: 'ground' as const }];
  const logs = [log, { ...log, id: 'following-day', booking_id: undefined, private_aircraft_registration: 'VH-XYZ', start_time: '2026-12-01T13:00:00Z' },
    { ...log, id: 'different-pilot', booking_id: undefined, private_aircraft_registration: 'VH-DEF', student_id: 'other' }];
  const stats = calculateAircraftStatistics(aircraft, bookings, logs, { start: '2026-12-01', end: '2026-12-01' }, 'instructor', 'pilot');

  assert.equal(stats.length, 2);
  assert.deepEqual(stats.find(row => row.status === 'private'), {
    id: 'private:VHABC', registration: 'VH-ABC', makeModel: 'Cessna 172', status: 'private',
    totalHours: 1.2, dualHours: 1.2, soloHours: 0, totalLandings: 3, totalTakeoffs: 3, totalBookings: 2, completedFlights: 1,
  });
});
