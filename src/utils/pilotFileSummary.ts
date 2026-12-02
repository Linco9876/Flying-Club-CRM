type CourseRecord = { courseId?: string | null; date: Date; bookingStartTime?: Date; dualTimeMin: number; soloTimeMin: number; status?: string };

function latestCourseActivity(records: CourseRecord[]) {
  const latest = new Map<string, number>();
  for (const record of records) {
    if (!record.courseId) continue;
    const time = (record.bookingStartTime || record.date).getTime();
    if (Number.isFinite(time)) latest.set(record.courseId, Math.max(latest.get(record.courseId) || 0, time));
  }
  return latest;
}

export function coursesByRecentActivity<T extends { id: string }>(courses: T[], records: CourseRecord[]): T[] {
  const latest = latestCourseActivity(records);
  return [...courses].sort((a, b) => (latest.get(b.id) || 0) - (latest.get(a.id) || 0));
}

type CourseEnrolment = { courseId: string; status: 'active' | 'completed' | 'withdrawn'; enrolledAt: Date };
type CourseProgress = { course: { id: string }; isComplete: boolean; recordsCount: number };

export function selectCurrentCourseProgress<T extends CourseProgress>(
  progress: T[],
  enrolments: CourseEnrolment[],
  records: CourseRecord[],
): T | null {
  const enrolmentByCourse = new Map(enrolments.map(enrolment => [enrolment.courseId, enrolment]));
  const latest = latestCourseActivity(records.filter(record => record.status !== 'draft'));

  return progress.flatMap(summary => {
    const enrolment = enrolmentByCourse.get(summary.course.id);
    if (summary.isComplete || (enrolment ? enrolment.status !== 'active' : summary.recordsCount === 0)) return [];

    return [{
      summary,
      hasActiveEnrolment: Number(Boolean(enrolment)),
      activityTime: Math.max(latest.get(summary.course.id) ?? 0, enrolment?.enrolledAt.getTime() || 0),
    }];
  }).sort((a, b) =>
    b.hasActiveEnrolment - a.hasActiveEnrolment || b.activityTime - a.activityTime
  )[0]?.summary ?? null;
}

export function courseFlightTotals(records: CourseRecord[], courseId: string) {
  return records.filter(record => record.courseId === courseId && record.status !== 'draft').reduce(
    (total, record) => ({ dual: total.dual + record.dualTimeMin, solo: total.solo + record.soloTimeMin }),
    { dual: 0, solo: 0 },
  );
}
