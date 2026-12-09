import { clubDate } from './aircraftLevies.ts';
import { normaliseSafetyOccurrenceTimestamp } from './safetyReportDateTime.ts';

export interface ReportDateRange {
  start: string;
  end: string;
}

export interface ReportDateSelection extends ReportDateRange {
  label: string;
}

export const reportDateRanges = (now = new Date()): ReportDateSelection[] => {
  const today = clubDate(now);
  const [year, month, day] = today.split('-').map(Number);
  const date = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
  const fy = month >= 7 ? year : year - 1;
  return [
    { label: 'This month', start: date(year, month, 1), end: date(year, month + 1, 0) },
    { label: 'Last 7 days', start: date(year, month, day - 6), end: today },
    { label: 'Last 30 days', start: date(year, month, day - 29), end: today },
    { label: 'Last month', start: date(year, month - 1, 1), end: date(year, month, 0) },
    { label: 'This financial year', start: date(fy, 7, 1), end: date(fy + 1, 6, 30) },
    { label: 'Last financial year', start: date(fy - 1, 7, 1), end: date(fy, 6, 30) },
  ];
};

export function isInReportDateRange(startTime: string, { start, end }: ReportDateRange): boolean {
  if (!start && !end) return true;
  const day = clubDate(startTime);
  return Boolean(day && (!start || day >= start) && (!end || day <= end));
}

export function reportDateBounds({ start, end }: ReportDateRange) {
  if (start && end && start > end) throw new RangeError('The end date must be on or after the start date.');
  const midnight = (day: string) => normaliseSafetyOccurrenceTimestamp(`${day}T00:00`, 'Australia/Sydney');
  const nextDay = end ? new Date(`${end}T00:00:00.000Z`) : undefined;
  if (nextDay) nextDay.setUTCDate(nextDay.getUTCDate() + 1);
  return {
    start: start ? midnight(start) : undefined,
    end: nextDay ? midnight(nextDay.toISOString().slice(0, 10)) : undefined,
  };
}
