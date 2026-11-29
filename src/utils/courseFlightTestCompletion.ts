export interface CourseFlightTestLessonRef {
  id: string;
  isFlightTest?: boolean;
}

export interface CourseFlightTestRecordRef {
  status: 'draft' | 'submitted' | 'locked';
  flightReviewResult?: 'pass' | 'fail' | 'not_assessed';
}

export interface CourseFlightTestCompletion {
  completedByFlightTest: boolean;
  passedFlightTestLessonIndex: number;
  inferredPassedLessonIds: Set<string>;
}

/**
 * A submitted or locked flight-test pass is the final competency decision for
 * the course. Lessons up to and including that test are therefore passed. The
 * pass is derived from the authoritative flight-test record so correcting or
 * deleting that record also corrects progress without falsifying historical
 * lesson records.
 */
export const getCourseFlightTestCompletion = <TRecord extends CourseFlightTestRecordRef>(
  lessons: CourseFlightTestLessonRef[],
  records: TRecord[],
  resolveLessonId: (record: TRecord) => string | undefined,
): CourseFlightTestCompletion => {
  const lessonIndexById = new Map(lessons.map((lesson, index) => [lesson.id, index]));
  const passedTestIds = new Set<string>();
  let passedFlightTestLessonIndex = -1;

  for (const record of records) {
    if (record.status === 'draft' || record.flightReviewResult !== 'pass') continue;

    const lessonId = resolveLessonId(record);
    const lessonIndex = lessonId ? lessonIndexById.get(lessonId) : undefined;
    if (lessonIndex === undefined || !lessons[lessonIndex]?.isFlightTest) continue;

    passedTestIds.add(lessons[lessonIndex].id);

    passedFlightTestLessonIndex = Math.max(passedFlightTestLessonIndex, lessonIndex);
  }

  return {
    completedByFlightTest: passedFlightTestLessonIndex >= 0
      && lessons.filter(lesson => lesson.isFlightTest).every(lesson => passedTestIds.has(lesson.id)),
    passedFlightTestLessonIndex,
    inferredPassedLessonIds: new Set(
      passedFlightTestLessonIndex >= 0
        ? lessons.slice(0, passedFlightTestLessonIndex + 1)
          .filter(lesson => !lesson.isFlightTest || passedTestIds.has(lesson.id)).map(lesson => lesson.id)
        : [],
    ),
  };
};

/** Lesson coverage or criteria alone cannot substitute for a required flight test. */
export const getCourseCompletionStatus = (
  lessons: CourseFlightTestLessonRef[],
  completedByFlightTest: boolean,
  completedByConfiguredRule: boolean,
  calculatedPercentage: number,
) => {
  const awaitingFlightTest = lessons.some(lesson => lesson.isFlightTest) && !completedByFlightTest;
  return {
    isComplete: completedByFlightTest || (!awaitingFlightTest && completedByConfiguredRule),
    percentage: completedByFlightTest ? 100 : Math.min(awaitingFlightTest ? 99 : 100, calculatedPercentage),
    awaitingFlightTest,
  };
};

export const getCourseLessonCompletionPercentage = (
  completedLessonCount: number,
  totalLessonCount: number,
  completedByFlightTest: boolean,
) => {
  if (completedByFlightTest) return 100;
  if (totalLessonCount <= 0) return 0;
  return Math.min(100, Math.round((completedLessonCount / totalLessonCount) * 100));
};
