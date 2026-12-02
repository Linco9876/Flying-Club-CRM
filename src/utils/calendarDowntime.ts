import { normaliseRecurrenceLimit } from './recurrenceLimits.ts';
import {
  addDays,
  addMonths,
  addWeeks,
  differenceInCalendarDays,
  format,
  parseISO,
  startOfWeek,
} from 'date-fns';

export interface TemporaryDowntimeDraft {
  startDate: string;
  endDate: string;
  startTime?: string;
  endTime?: string;
  reason?: string;
}

export type DowntimeSeriesDraft = TemporaryDowntimeDraft & { availableForSupervision?: boolean };

export const buildDowntimeSeriesUpdate = <T extends DowntimeSeriesDraft>(
  periods: T[],
  original: DowntimeSeriesDraft,
  edited: DowntimeSeriesDraft,
): T[] => {
  const startShift = differenceInCalendarDays(parseISO(edited.startDate), parseISO(original.startDate));
  const endShift = differenceInCalendarDays(parseISO(edited.endDate), parseISO(original.endDate));
  const timesChanged = edited.startTime !== original.startTime || edited.endTime !== original.endTime;

  return periods.map(period => ({
    ...period,
    startDate: startShift ? formatDateOnly(addDays(parseISO(period.startDate), startShift)) : period.startDate,
    endDate: endShift ? formatDateOnly(addDays(parseISO(period.endDate), endShift)) : period.endDate,
    ...(timesChanged ? { startTime: edited.startTime, endTime: edited.endTime } : {}),
    ...(edited.reason !== original.reason ? { reason: edited.reason } : {}),
    ...(edited.availableForSupervision !== original.availableForSupervision
      ? { availableForSupervision: edited.availableForSupervision } : {}),
  }));
};

export interface CalendarBookingPeriod {
  startTime: string | Date;
  endTime: string | Date;
}

export class BusyBookingCancelled extends Error {
  constructor() {
    super('Booking cancelled at the instructor Busy warning');
  }
}

export type DowntimeRecurrenceFrequency = 'daily' | 'weekly' | 'monthly';
export type DowntimeRecurrenceEndMode = 'on' | 'after';

export interface DowntimeRecurrenceRule {
  enabled: boolean;
  frequency: DowntimeRecurrenceFrequency;
  interval: number;
  weekdays: number[];
  endMode: DowntimeRecurrenceEndMode;
  untilDate: string;
  count: number;
}

export interface RecurringDowntimeOccurrence {
  startDate: string;
  endDate: string;
}

export const MAX_DOWNTIME_RECURRENCE_OCCURRENCES = 12;

export const buildDefaultDowntimeRecurrence = (): DowntimeRecurrenceRule => ({
  enabled: false,
  frequency: 'weekly',
  interval: 1,
  weekdays: [],
  endMode: 'after',
  untilDate: '',
  count: 2,
});

export const REGULAR_UNAVAILABLE_BACKGROUND = 'rgba(156, 163, 175, 0.35)';
export const TEMPORARY_DOWNTIME_BACKGROUND = `repeating-linear-gradient(
  45deg,
  rgba(249, 115, 22, 0.62),
  rgba(249, 115, 22, 0.62) 4px,
  rgba(249, 115, 22, 0.10) 4px,
  rgba(249, 115, 22, 0.10) 9px
)`;

export const BUSY_SUPERVISION_BACKGROUND = 'repeating-linear-gradient(0deg, rgba(6, 182, 212, 0.40) 0 2px, rgba(6, 182, 212, 0.10) 2px 8px)';

export const getCalendarUnavailabilityBackground = (source?: 'absence' | 'schedule' | 'aircraft-downtime', availableForSupervision = false) => {
  if (source === 'aircraft-downtime') return 'repeating-linear-gradient(135deg, rgba(124, 58, 237, .32) 0 3px, rgba(124, 58, 237, .14) 3px 8px)';
  return source === 'absence'
    ? availableForSupervision ? BUSY_SUPERVISION_BACKGROUND : TEMPORARY_DOWNTIME_BACKGROUND
    : REGULAR_UNAVAILABLE_BACKGROUND;
};

export const canManageCalendarDowntime = (
  downtimeOwnerId: string | null | undefined,
  currentUserId: string | null | undefined,
  isAdmin: boolean,
) => Boolean(downtimeOwnerId && currentUserId && (isAdmin || downtimeOwnerId === currentUserId));

export const getSydneyDateTimeParts = (value: string | Date) => {
  const date = value instanceof Date ? value : new Date(value);
  const parts = new Intl.DateTimeFormat('en-AU', {
    timeZone: 'Australia/Sydney',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const valueFor = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find(part => part.type === type)?.value || '';

  return {
    date: `${valueFor('year')}-${valueFor('month')}-${valueFor('day')}`,
    time: `${valueFor('hour')}:${valueFor('minute')}`,
  };
};

const nextDate = (value: string) => {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
};

const previousDate = (value: string) => {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
};

/**
 * Matches the database's downtime rules: an all-day period affects every booking
 * on its dates, while a timed multi-day period repeats the same time window on
 * each included Sydney calendar day.
 */
export const doesTemporaryDowntimeOverlapBooking = (
  downtime: Pick<TemporaryDowntimeDraft, 'startDate' | 'endDate' | 'startTime' | 'endTime'>,
  booking: CalendarBookingPeriod,
) => {
  const bookingStart = getSydneyDateTimeParts(booking.startTime);
  const bookingEnd = getSydneyDateTimeParts(booking.endTime);
  const bookingLastDate = bookingEnd.time === '00:00' && bookingEnd.date > bookingStart.date
    ? previousDate(bookingEnd.date)
    : bookingEnd.date;
  const firstDate = bookingStart.date > downtime.startDate ? bookingStart.date : downtime.startDate;
  const lastDate = bookingLastDate < downtime.endDate ? bookingLastDate : downtime.endDate;

  if (firstDate > lastDate) return false;
  if (!downtime.startTime || !downtime.endTime) return true;

  for (let date = firstDate; date <= lastDate; date = nextDate(date)) {
    const bookingStartTime = date === bookingStart.date ? bookingStart.time : '00:00';
    const bookingEndTime = date === bookingEnd.date ? bookingEnd.time : '24:00';
    if (bookingStartTime < downtime.endTime && bookingEndTime > downtime.startTime) {
      return true;
    }
  }

  return false;
};

export const getTemporaryDowntimeValidationError = (draft: TemporaryDowntimeDraft) => {
  if (!draft.startDate || !draft.endDate) return 'Choose a start and end date';
  if (draft.endDate < draft.startDate) return 'The end date cannot be before the start date';

  const hasStartTime = Boolean(draft.startTime);
  const hasEndTime = Boolean(draft.endTime);
  if (hasStartTime !== hasEndTime) return 'Choose both a start and end time, or make the downtime all day';
  if (hasStartTime && hasEndTime && draft.startTime! >= draft.endTime!) {
    return 'The end time must be after the start time';
  }
  if (!draft.reason?.trim()) return 'Enter a short reason for the downtime';
  return null;
};

export const getDowntimeRecurrenceValidationError = (
  rule: DowntimeRecurrenceRule,
  firstStartDate: string,
  maxOccurrences = MAX_DOWNTIME_RECURRENCE_OCCURRENCES,
) => {
  maxOccurrences = normaliseRecurrenceLimit(maxOccurrences);
  if (!rule.enabled) return null;
  if (!['on', 'after'].includes(rule.endMode)) return 'Choose an end date or a number of occurrences';
  if (!Number.isInteger(rule.interval) || rule.interval < 1 || rule.interval > 12) {
    return 'Choose a repeat interval from 1 to 12';
  }
  if (rule.frequency === 'weekly' && rule.weekdays.length === 0) {
    return 'Choose at least one weekday';
  }
  if (rule.endMode === 'after' && (
    !Number.isInteger(rule.count)
    || rule.count < 2
    || rule.count > maxOccurrences
  )) {
    return `Choose between 2 and ${maxOccurrences} occurrences`;
  }
  if (rule.endMode === 'on' && (!rule.untilDate || rule.untilDate <= firstStartDate)) {
    return 'Choose an end date after the first downtime period';
  }
  return null;
};

const formatDateOnly = (date: Date) => format(date, 'yyyy-MM-dd');

export const buildRecurringDowntimeOccurrences = (
  template: Pick<TemporaryDowntimeDraft, 'startDate' | 'endDate'>,
  rule: DowntimeRecurrenceRule,
  maxOccurrences = MAX_DOWNTIME_RECURRENCE_OCCURRENCES,
): RecurringDowntimeOccurrence[] => {
  maxOccurrences = normaliseRecurrenceLimit(maxOccurrences);
  const firstStart = parseISO(template.startDate);
  const firstEnd = parseISO(template.endDate);
  const durationDays = Math.max(0, differenceInCalendarDays(firstEnd, firstStart));
  const occurrences: RecurringDowntimeOccurrence[] = [{
    startDate: template.startDate,
    endDate: template.endDate,
  }];

  if (!rule.enabled) return occurrences;
  const error = getDowntimeRecurrenceValidationError(rule, template.startDate, maxOccurrences);
  if (error) throw new Error(error);

  const maximumOccurrences = rule.endMode === 'after'
    ? Math.min(rule.count, maxOccurrences)
    : maxOccurrences;
  const untilDate = rule.endMode === 'on' ? parseISO(rule.untilDate) : null;

  const appendCandidate = (candidateStart: Date) => {
    if (candidateStart <= firstStart) return false;
    if (untilDate && candidateStart > untilDate) return true;
    occurrences.push({
      startDate: formatDateOnly(candidateStart),
      endDate: formatDateOnly(addDays(candidateStart, durationDays)),
    });
    return occurrences.length >= maximumOccurrences;
  };

  if (rule.frequency === 'daily') {
    for (let index = 1; occurrences.length < maximumOccurrences; index += 1) {
      if (appendCandidate(addDays(firstStart, index * rule.interval))) break;
    }
    return occurrences;
  }

  if (rule.frequency === 'monthly') {
    for (let index = 1; occurrences.length < maximumOccurrences; index += 1) {
      if (appendCandidate(addMonths(firstStart, index * rule.interval))) break;
    }
    return occurrences;
  }

  const weekdays = [...new Set(rule.weekdays)]
    .filter((day) => Number.isInteger(day) && day >= 0 && day <= 6)
    .sort((a, b) => a - b);
  if (weekdays.length === 0) return occurrences;
  const firstWeekStart = startOfWeek(firstStart, { weekStartsOn: 0 });

  for (let weekIndex = 0; occurrences.length < maximumOccurrences; weekIndex += 1) {
    const weekStart = addWeeks(firstWeekStart, weekIndex * rule.interval);
    for (const weekday of weekdays) {
      if (appendCandidate(addDays(weekStart, weekday))) return occurrences;
    }
  }

  return occurrences;
};
