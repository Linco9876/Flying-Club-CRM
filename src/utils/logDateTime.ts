/** Browser-local values for datetime-local controls. Never convert an incomplete edit. */
export const toLocalDateTimeInputValue = (value: Date | string) => {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

export const localDateTimeInputToIso = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(value)) return '';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && toLocalDateTimeInputValue(date) === value.slice(0, 16) ? date.toISOString() : '';
};

export const groundSessionTimes = (start: string, hours: number) => {
  const startTime = localDateTimeInputToIso(start);
  if (!startTime || !Number.isFinite(hours) || hours <= 0) return null;
  const duration = Math.max(0.25, Math.ceil((hours - Number.EPSILON) * 4) / 4);
  const end = new Date(new Date(startTime).getTime() + duration * 3600000);
  if (!Number.isFinite(end.getTime())) return null;
  return { start_time: startTime, end_time: end.toISOString(), duration_hours: duration };
};

/** Invalid or incomplete calendar dates must not reach date formatting in render. */
export const offsetDateInputValue = (value: string, days: number) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
  const date = new Date(`${value}T12:00:00`);
  if (!Number.isFinite(date.getTime()) || toLocalDateTimeInputValue(date).slice(0, 10) !== value) return '';
  date.setDate(date.getDate() + days);
  return toLocalDateTimeInputValue(date).slice(0, 10);
};

export const validDateTimeRange = (start: string, end: string) => {
  if (!start || !end) return false;
  const startMs = new Date(start).getTime();
  const endMs = new Date(end).getTime();
  return Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs;
};
