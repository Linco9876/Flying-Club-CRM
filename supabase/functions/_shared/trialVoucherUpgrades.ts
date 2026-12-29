// Work in cents so the displayed difference and the amount charged agree.
type Flight = { price: number; durationMinutes: number };

export function flightUpgradeCents(base: Flight, target: Flight): number {
  const before = Math.round(Number(base.price) * 100);
  const after = Math.round(Number(target.price) * 100);
  if (!Number.isSafeInteger(before) || !Number.isSafeInteger(after) || before <= 0 || after <= before) return 0;
  if (!(base.durationMinutes > 0 && target.durationMinutes >= base.durationMinutes)) return 0;
  return after - before;
}
