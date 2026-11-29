export const CancellationFeeDefinitions = () => (
  <div className="space-y-1 rounded-lg border border-gray-200 bg-gray-50 p-3 text-xs leading-5 text-gray-600 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300">
    <p><strong>Late cancellation:</strong> cancelling with less notice than the instructor or private-flight notice period shown for the booking.</p>
    <p><strong>No-show:</strong> the person did not attend their booked session and did not cancel beforehand. Use this only once the session’s scheduled end time has passed.</p>
    <p>The selected reason determines the fee category. Attendance is not detected automatically, and any fee is recorded for admin review.</p>
  </div>
);
