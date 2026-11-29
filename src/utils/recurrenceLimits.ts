export const DEFAULT_RECURRENCE_LIMIT = 12;
export const normaliseRecurrenceLimit = (value?: number | null) =>
  Number.isInteger(value) && value! >= 2 && value! <= 52 ? value! : DEFAULT_RECURRENCE_LIMIT;
