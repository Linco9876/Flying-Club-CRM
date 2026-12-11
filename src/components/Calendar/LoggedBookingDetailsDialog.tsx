import { useEffect, useId, useRef } from 'react';
import { format, isSameDay } from 'date-fns';
import { X } from 'lucide-react';
import type { Booking } from '../../types';

interface LoggedBookingDetailsDialogProps {
  booking: Booking;
  hirerName: string;
  instructorName: string;
  aircraftName?: string;
  supervisorName?: string;
  onClose: () => void;
}

export function LoggedBookingDetailsDialog({
  booking, hirerName, instructorName, aircraftName, supervisorName, onClose,
}: LoggedBookingDetailsDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const start = new Date(booking.startTime);
  const end = new Date(booking.endTime);
  const notes = booking.notes?.trim();
  const fields = [
    ['Hirer', hirerName],
    ['Instructor', instructorName],
    ['Aircraft', aircraftName],
    ['Location', booking.location],
    ['Supervisor', supervisorName],
    ['Payment type', booking.paymentType],
  ];

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onClose={event => {
        if (!event.currentTarget.open) onClose();
      }}
      onClick={event => {
        if (event.target === event.currentTarget) dialog.current?.close();
      }}
      className="m-auto max-h-[calc(var(--portal-viewport-height)*0.85)] w-[calc(100%_-_2rem)] max-w-md overflow-y-auto overscroll-contain rounded-2xl bg-white p-0 text-left text-slate-900 shadow-2xl backdrop:bg-slate-950/50 dark:bg-slate-900 dark:text-slate-100"
    >
      <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4 dark:border-slate-700">
        <div>
          <h2 id={titleId} className="text-lg font-semibold">
            {booking.bookingKind === 'ground' ? 'Ground session details' : 'Booking details'}
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
            {format(start, 'EEEE, d MMMM yyyy')}
          </p>
          <p className="text-sm font-medium">
            {format(start, 'HH:mm')} – {format(end, isSameDay(start, end) ? 'HH:mm' : 'EEE d MMM, HH:mm')}
          </p>
        </div>
        <button
          type="button"
          autoFocus
          aria-label="Close booking details"
          onClick={() => dialog.current?.close()}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 break-words px-5 py-4 text-sm">
        {fields.map(([label, value]) => value && (
          <div key={label}>
            <dt className="text-slate-600 dark:text-slate-300">{label}</dt>
            <dd className="font-medium">{value}</dd>
          </div>
        ))}
        {notes && (
          <div className="col-span-2">
            <dt className="text-slate-600 dark:text-slate-300">Booking notes</dt>
            <dd className="mt-1 whitespace-pre-wrap">{notes}</dd>
          </div>
        )}
      </dl>
    </dialog>
  );
}
