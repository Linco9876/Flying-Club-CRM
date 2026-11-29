/** An explicit switch to Lesson must not reopen a previously selected test. */
export function lessonEntryStep(
  course: { lessons: { id: string; isFlightTest?: boolean; flightReviewTemplateId?: string }[] } | undefined,
  lessonId: string,
): 'course' | 'lesson' | 'form' {
  if (!course) return 'course';
  const lesson = course.lessons.find(item => item.id === lessonId);
  if (!lesson || lesson.isFlightTest || lesson.flightReviewTemplateId) return 'lesson';
  return 'form';
}
