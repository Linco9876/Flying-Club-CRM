export const defaultCalendarFilters = {
  lastView: '' as '' | 'day' | 'week' | 'month' | 'list',
  resourceFilter: 'both' as 'all' | 'both' | 'aircraft' | 'instructors',
  timeSpacing: 'auto' as 'auto' | 'compact' | 'comfortable',
  showWaitlistedBookings: true, showPendingBookings: true, show24Hours: false,
  showCancelledBookings: false, showUnavailableBlocks: true,
  hideAllDayUnavailableResources: false, showDaylightOverlay: false,
  showSupervisionBlocks: true, highlightUnlogged: false, daylightLocationId: '',
  selectedAircraftId: '', selectedInstructorId: '',
  monthResourceType: 'aircraft' as 'aircraft' | 'instructor', monthResourceId: '',
  listPilotFilter: '', listInstructorFilter: '', listResourceFilter: '',
  listSearchQuery: '', listSort: 'ascending' as 'ascending' | 'descending',
  listBookingTypeFilter: 'all' as 'all' | 'flight' | 'ground' | 'guest',
  listStatusFilter: 'all' as 'all' | 'confirmed' | 'pending_approval' | 'pending_supervision' | 'waitlist' | 'logged' | 'not_logged' | 'completed' | 'no-show' | 'cancelled',
};
export type CalendarFilters = typeof defaultCalendarFilters;

export function readCalendarFilters(value: unknown, highlightDefault = false): CalendarFilters {
  const result = { ...defaultCalendarFilters, highlightUnlogged: highlightDefault };
  if (!value || typeof value !== 'object' || Array.isArray(value)) return result;
  const enums: Record<string, string[]> = {
    lastView: ['', 'day', 'week', 'month', 'list'],
    resourceFilter: ['all', 'both', 'aircraft', 'instructors'],
    timeSpacing: ['auto', 'compact', 'comfortable'],
    monthResourceType: ['aircraft', 'instructor'],
    listSort: ['ascending', 'descending'],
    listBookingTypeFilter: ['all', 'flight', 'ground', 'guest'],
    listStatusFilter: ['all', 'confirmed', 'pending_approval', 'pending_supervision', 'waitlist', 'logged', 'not_logged', 'completed', 'no-show', 'cancelled'],
  };
  for (const key of Object.keys(result) as (keyof CalendarFilters)[]) {
    const candidate = (value as Record<string, unknown>)[key];
    if (typeof candidate !== typeof result[key]) continue;
    if (enums[key] && !enums[key].includes(candidate as string)) continue;
    Object.assign(result, { [key]: candidate });
  }
  return result;
}
