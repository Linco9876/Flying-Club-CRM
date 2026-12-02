import { useId, type ReactNode } from 'react';
import { KeyboardDialogFrame } from '../common/KeyboardDialogFrame';

interface CalendarTimeSlotDialogProps {
  title: string;
  summary: string;
  bookingDescription?: string;
  onCreateBooking?: () => void;
  onCancel: () => void;
  busy?: boolean;
  children: ReactNode;
}

export function CalendarTimeSlotDialog({
  title, summary, bookingDescription, onCreateBooking, onCancel, busy, children,
}: CalendarTimeSlotDialogProps) {
  const headingId = useId();

  return (
    <KeyboardDialogFrame className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        onKeyDown={event => {
          if (busy || event.key !== 'Escape' || event.defaultPrevented) return;
          event.stopPropagation();
          onCancel();
        }}
        className="max-h-[calc(var(--keyboard-dialog-height)-2rem)] w-full max-w-sm overflow-y-auto rounded-lg border border-gray-200 bg-white shadow-xl dark:border-slate-700 dark:bg-slate-900"
      >
        <div className="border-b border-gray-200 px-4 py-3 dark:border-slate-700">
          <h3 id={headingId} className="text-base font-semibold text-gray-900 dark:text-white">{title}</h3>
          <p className="mt-1 text-sm text-gray-600 dark:text-slate-300">{summary}</p>
        </div>

        <div className="space-y-4 p-4">
          {onCreateBooking && (
            <button
              type="button"
              autoFocus
              disabled={busy}
              onClick={onCreateBooking}
              className="w-full rounded-md border border-blue-200 bg-blue-50 px-4 py-3 text-left transition-colors hover:bg-blue-100 disabled:opacity-50 dark:border-blue-700 dark:bg-blue-950 dark:hover:bg-blue-900"
            >
              <span className="block text-sm font-semibold text-blue-900 dark:text-blue-100">Create booking</span>
              <span className="mt-1 block text-xs text-blue-700 dark:text-blue-200">{bookingDescription}</span>
            </button>
          )}
          {children}
        </div>

        <div className="flex justify-end border-t border-gray-200 bg-gray-50 px-4 py-3 dark:border-slate-700 dark:bg-slate-800">
          <button
            type="button"
            autoFocus={!onCreateBooking}
            disabled={busy}
            onClick={onCancel}
            className="rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-100 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-700"
          >
            Cancel
          </button>
        </div>
      </section>
    </KeyboardDialogFrame>
  );
}
