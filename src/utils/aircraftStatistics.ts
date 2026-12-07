import type { ReportAircraft, ReportBooking, ReportFlightLog } from '../hooks/useReportsData';
import { clubDate } from './aircraftLevies.ts';
import { isPrivateAircraft, normaliseAircraftRegistration } from './privateAircraft.ts';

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

export const aircraftDateRanges = (now = new Date()) => {
  const today = clubDate(now);
  const [year, month, day] = today.split('-').map(Number);
  const date = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
  const fy = month >= 7 ? year : year - 1;
  return [
    { label: 'Last 7 days', start: date(year, month, day - 6), end: today },
    { label: 'Last 30 days', start: date(year, month, day - 29), end: today },
    { label: 'Last month', start: date(year, month - 1, 1), end: date(year, month, 0) },
    { label: 'This financial year', start: date(fy, 7, 1), end: date(fy + 1, 6, 30) },
    { label: 'Last financial year', start: date(fy - 1, 7, 1), end: date(fy, 6, 30) },
  ];
};

export function calculateAircraftStatistics(
  aircraft: ReportAircraft[], bookings: ReportBooking[], flightLogs: ReportFlightLog[],
  dateRange: { start: string; end: string }, instructorFilter: string, pilotFilter: string,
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
    if (!dateRange.start && !dateRange.end) return true;
    const day = clubDate(record.start_time);
    return Boolean(day && (!dateRange.start || day >= dateRange.start) && (!dateRange.end || day <= dateRange.end));
  };

  const privateLogsByBooking = new Map(flightLogs.filter(log => log.booking_id && isPrivateAircraft(log.aircraft_id))
    .map(log => [log.booking_id, log]));
  const statsFor = (record: ReportFlightLog | ReportBooking, linkedLog?: ReportFlightLog) => {
    if (!isPrivateAircraft(record.aircraft_id)) return rows.get(record.aircraft_id);
    const registration = normaliseAircraftRegistration(linkedLog?.private_aircraft_registration || record.private_aircraft_registration);
    const makeModel = (linkedLog?.private_aircraft_type || record.private_aircraft_type || '').trim();
    const id = `private:${registration.replace(/[^A-Z0-9]/g, '')}`;
    const row = rows.get(id) ?? addAircraft(id, registration || 'Private aircraft', makeModel, 'private');
    if (!row.makeModel) row.makeModel = makeModel;
    return row;
  };

  for (const log of flightLogs) {
    if (!matches(log)) continue;
    const row = statsFor(log);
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
    const linkedLog = privateLogsByBooking.get(booking.id);
    const row = statsFor(booking, linkedLog);
    if (!row) continue;
    row.totalBookings++;
    if (booking.flight_logged || booking.status === 'completed' || linkedLog) row.completedFlights++;
  }

  return [...rows.values()];
}
