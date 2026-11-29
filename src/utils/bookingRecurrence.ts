import { addDays, addWeeks, addMonths } from 'date-fns';
const getRecurringDateOffset = (date: Date, frequency: string, index: number, interval = 1) => {
  const step = Math.max(1, interval);
  if (frequency === 'daily') return addDays(date, index * step);
  if (frequency === 'monthly') return addMonths(date, index * step);
  return addWeeks(date, index * step);
};

export const buildRecurringStartTimes = (startTime: Date, recurrence: any, maxOccurrences = 12) => {
  if (!recurrence?.enabled) return [startTime];

  if (!['on', 'after'].includes(recurrence.endMode)) throw new Error('Choose an end date or a number of occurrences.');
  if (recurrence.endMode === 'after' && (!Number.isInteger(recurrence.count) || recurrence.count < 2 || recurrence.count > maxOccurrences)) throw new Error(`Choose between 2 and ${maxOccurrences} occurrences.`);
  if (recurrence.endMode === 'on' && (!recurrence.untilDate || !Number.isFinite(new Date(recurrence.untilDate).getTime()))) throw new Error('Choose a valid repeat end date.');
  const requestedCount = recurrence.endMode === 'on'
    ? maxOccurrences
    : Math.max(1, Math.min(Number(recurrence.count) || 1, maxOccurrences));
  const untilDate = recurrence.endMode === 'on' && recurrence.untilDate
    ? new Date(`${recurrence.untilDate}T23:59:59`)
    : null;
  const frequency = recurrence.frequency || 'weekly';
  const interval = Math.max(1, Number(recurrence.interval) || 1);

  if (frequency !== 'weekly') {
    const dates: Date[] = [];
    for (let index = 0; index < requestedCount; index += 1) {
      const candidate = getRecurringDateOffset(startTime, frequency, index, interval);
      if (untilDate && candidate > untilDate) break;
      dates.push(candidate);
    }
    return dates.length > 0 ? dates : [startTime];
  }

  const selectedWeekdays = Array.isArray(recurrence.weekdays) && recurrence.weekdays.length > 0
    ? [...recurrence.weekdays].map(Number).filter(day => day >= 0 && day <= 6)
    : [startTime.getDay()];
  const startWeekAnchor = addDays(startTime, -startTime.getDay());
  const dates: Date[] = [];

  for (let weekIndex = 0; dates.length < requestedCount && weekIndex < maxOccurrences * interval; weekIndex += interval) {
    for (const weekday of selectedWeekdays) {
      const candidate = addDays(startWeekAnchor, weekIndex * 7 + weekday);
      candidate.setHours(startTime.getHours(), startTime.getMinutes(), startTime.getSeconds(), startTime.getMilliseconds());
      if (candidate < startTime) continue;
      if (untilDate && candidate > untilDate) return dates.length > 0 ? dates : [startTime];
      dates.push(new Date(candidate));
      if (dates.length >= requestedCount) break;
    }
  }

  return dates.length > 0 ? dates : [startTime];
};

