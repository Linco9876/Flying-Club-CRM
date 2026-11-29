export const INSTRUCTOR_SETUP_EVENT = 'bfc-instructor-role-added';
export const instructorRoles = ['instructor', 'senior_instructor', 'cfi', 'dcfi'];

export function hasNewInstructorRole(previous: string[], next: string[]) {
  return next.some(role => instructorRoles.includes(role) && !previous.includes(role));
}

/** UI-only prompt: no saved checklist or recurring reminders. */
export function promptInstructorSetup(userId: string, name: string, previous: string[], next: string[]) {
  if (hasNewInstructorRole(previous, next)) {
    window.dispatchEvent(new CustomEvent(INSTRUCTOR_SETUP_EVENT, { detail: { userId, name } }));
  }
}
