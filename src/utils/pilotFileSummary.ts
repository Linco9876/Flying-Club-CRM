type CourseRecord = { courseId?: string | null; date: Date; bookingStartTime?: Date; dualTimeMin: number; soloTimeMin: number; status?: string };

export function coursesByRecentActivity<T extends { id: string }>(courses: T[], records: CourseRecord[]): T[] {
  const latest = new Map<string, number>();
  for (const record of records) {
    if (!record.courseId) continue;
    const time = (record.bookingStartTime || record.date).getTime();
    if (Number.isFinite(time)) latest.set(record.courseId, Math.max(latest.get(record.courseId) || 0, time));
  }
  return [...courses].sort((a, b) => (latest.get(b.id) || 0) - (latest.get(a.id) || 0));
}

export function courseFlightTotals(records: CourseRecord[], courseId: string) {
  return records.filter(record => record.courseId === courseId && record.status !== 'draft').reduce(
    (total, record) => ({ dual: total.dual + record.dualTimeMin, solo: total.solo + record.soloTimeMin }),
    { dual: 0, solo: 0 },
  );
}
