/** Stop at the first blocked slot, even when pointer movement skips over it. */
export const clampCalendarSelection = (
  anchor: number,
  target: number,
  isBlocked: (slot: number) => boolean,
): number => {
  const direction = target >= anchor ? 1 : -1;
  let end = anchor;
  for (let slot = anchor + direction; direction > 0 ? slot <= target : slot >= target; slot += direction) {
    if (isBlocked(slot)) break;
    end = slot;
  }
  return end;
};
