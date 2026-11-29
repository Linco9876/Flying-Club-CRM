export function bookingCancellationNoticeHours(
  booking: { instructorId?: string | null } | null | undefined,
  settings: {
    cancellation_notice_hours?: number;
    instructor_cancellation_notice_hours?: number;
    private_cancellation_notice_hours?: number;
  } | null | undefined,
): number {
  return (booking?.instructorId
    ? settings?.instructor_cancellation_notice_hours
    : settings?.private_cancellation_notice_hours) ?? settings?.cancellation_notice_hours ?? 0;
}
