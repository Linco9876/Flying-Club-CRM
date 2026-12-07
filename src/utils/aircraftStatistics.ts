import type { ReportAircraft, ReportBooking, ReportFlightLog } from '../hooks/useReportsData';
import { isInReportDateRange, type ReportDateRange } from './reportDateRanges.ts';
import { isPrivateAircraft } from './privateAircraft.ts';

export interface AircraftStats {
  id: string;
  registration: string;
  makeModel: string;
  status: string;
  totalHours: number;
  dualHours: number;
  soloHours: number;
  totalLandings: number;
  totalTakeoffs: number;
  totalBookings: number;
  completedFlights: number;
}

export function calculateAircraftStatistics(
  aircraft: ReportAircraft[], bookings: ReportBooking[], flightLogs: ReportFlightLog[],
  dateRange: ReportDateRange, instructorFilter: string, pilotFilter: string,
): AircraftStats[] {
  const rows = new Map<string, AircraftStats>();
  const addAircraft = (id: string, registration: string, makeModel: string, status: string) => {
    const row = {
      id, registration, makeModel, status, totalHours: 0, dualHours: 0, soloHours: 0,
      totalLandings: 0, totalTakeoffs: 0, totalBookings: 0, completedFlights: 0,
    };
    rows.set(id, row);
    return row;
  };

  for (const item of aircraft) {
    if (!isPrivateAircraft(item.id)) addAircraft(item.id, item.registration, `${item.make} ${item.model}`.trim(), item.status);
  }

  const matches = (record: ReportBooking | ReportFlightLog) => {
    if (instructorFilter && record.instructor_id !== instructorFilter) return false;
    if (pilotFilter && record.student_id !== pilotFilter) return false;
    return isInReportDateRange(record.start_time, dateRange);
  };

  const statsFor = (aircraftId: string) => {
    const existing = rows.get(aircraftId);
    if (existing || !isPrivateAircraft(aircraftId)) return existing;
    return addAircraft(aircraftId, 'Private aircraft', '', 'private');
  };

  const privateLoggedBookingIds = new Set<string>();
  for (const log of flightLogs) {
    if (log.booking_id && isPrivateAircraft(log.aircraft_id)) privateLoggedBookingIds.add(log.booking_id);
    if (!matches(log)) continue;
    const row = statsFor(log.aircraft_id);
    if (!row) continue;
    const dual = Number(log.dual_time) || 0;
    const solo = Number(log.solo_time) || 0;
    row.dualHours += dual;
    row.soloHours += solo;
    row.totalHours += Number(log.flight_duration) || (dual + solo);
    row.totalLandings += Number(log.landings) || 0;
    row.totalTakeoffs += Number(log.takeoffs) || 0;
  }

  for (const booking of bookings) {
    if (booking.booking_kind === 'ground' || !matches(booking)) continue;
    const row = statsFor(booking.aircraft_id);
    if (!row) continue;
    row.totalBookings++;
    if (booking.flight_logged || booking.status === 'completed' || privateLoggedBookingIds.has(booking.id)) row.completedFlights++;
  }

  return [...rows.values()];
}
