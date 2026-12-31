import { normaliseSafetyOccurrenceTimestamp, safetyOccurrenceInputValue } from './safetyReportDateTime';

const zone = 'Australia/Melbourne';
export const deliveryTimeInput = (date: Date) => safetyOccurrenceInputValue(date, zone).slice(0, 16);

export const deliveryTimeIso = (input: string) => {
  try {
    return normaliseSafetyOccurrenceTimestamp(input, zone);
  } catch {
    return undefined; // Includes local times skipped at the start of daylight saving.
  }
};

export const deliveryTimeLabel = (date: Date) => date.toLocaleString('en-AU', {
  timeZone: zone, dateStyle: 'medium', timeStyle: 'short',
}) + ' Bendigo time';
