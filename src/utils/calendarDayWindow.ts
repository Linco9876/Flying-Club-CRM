interface CalendarPeriod {
  startTime: Date;
  endTime: Date;
}

export function calendarDayWindow(date: Date, startHour: number, endHour: number): CalendarPeriod {
  const startTime = new Date(date);
  const endTime = new Date(date);
  startTime.setHours(startHour, 0, 0, 0);
  endTime.setHours(endHour, 0, 0, 0);
  return { startTime, endTime };
}

export function clipCalendarPeriod(period: CalendarPeriod, window: CalendarPeriod): CalendarPeriod | null {
  const start = Math.max(period.startTime.getTime(), window.startTime.getTime());
  const end = Math.min(period.endTime.getTime(), window.endTime.getTime());
  return start < end ? { startTime: new Date(start), endTime: new Date(end) } : null;
}

export function getCalendarGridPosition(period: CalendarPeriod, date: Date, startHour: number, endHour: number, slotMinutes: number) {
  const window = calendarDayWindow(date, startHour, endHour);
  const visible = clipCalendarPeriod(period, window);
  if (!visible) return null;

  const minutes = (time: Date) => time.getHours() * 60 + time.getMinutes() + time.getSeconds() / 60;
  const start = visible.startTime.getTime() === window.startTime.getTime()
    ? 0 : minutes(visible.startTime) - startHour * 60;
  const end = visible.endTime.getTime() === window.endTime.getTime()
    ? (endHour - startHour) * 60 : minutes(visible.endTime) - startHour * 60;
  const startSlot = Math.floor(start / slotMinutes);
  return {
    gridRowStart: startSlot + 1,
    gridRowEnd: Math.max(startSlot + 2, Math.ceil(end / slotMinutes) + 1),
    startOffset: (start % slotMinutes) / slotMinutes,
    clipped: visible.startTime.getTime() > period.startTime.getTime()
      || visible.endTime.getTime() < period.endTime.getTime(),
  };
}

export function calendarAvailability(periods: CalendarPeriod[], window: CalendarPeriod) {
  const covered = periods.flatMap(period => {
    const visible = clipCalendarPeriod(period, window);
    return visible ? [{ start: visible.startTime.getTime(), end: visible.endTime.getTime() }] : [];
  }).sort((a, b) => a.start - b.start);

  let busy = 0;
  let coveredUntil = window.startTime.getTime();
  for (const period of covered) {
    busy += Math.max(0, period.end - Math.max(period.start, coveredUntil));
    coveredUntil = Math.max(coveredUntil, period.end);
  }
  const total = window.endTime.getTime() - window.startTime.getTime();
  if (busy >= total) return 'unavailable';
  if (busy >= total * 0.75) return 'limited';
  return 'available';
}
