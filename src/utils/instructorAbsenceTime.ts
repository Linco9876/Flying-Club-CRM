// Availability intervals are end-exclusive: an absence ending at 14:00
// must allow a booking starting at 14:00, without adding an extra minute.
export const buildAbsenceDateTime = (date: Date, time: string | null | undefined, fallback: 'start' | 'end') => {
  if (!time) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + (fallback === 'end' ? 1 : 0));
  }
  const [hour, minute, second = 0] = time.split(':').map(Number);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), hour, minute, second);
};
