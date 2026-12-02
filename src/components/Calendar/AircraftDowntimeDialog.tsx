import { useState } from 'react';
import { format } from 'date-fns';
import { Link } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import type { AircraftDowntime, AircraftDowntimeConflict } from '../../lib/aircraftDowntime';
import { localDateTimeInputToIso } from '../../utils/logDateTime';
import { SearchableSelect } from '../common/SearchableSelect';
import { CalendarTimeSlotDialog } from './CalendarTimeSlotDialog';
import toast from 'react-hot-toast';

export interface AircraftDowntimeSelection {
  aircraftId: string;
  start: string;
  end: string;
  block?: AircraftDowntime;
}

interface AircraftDowntimeDialogProps {
  selection: AircraftDowntimeSelection;
  registration: string;
  types: string[];
  onCreateBooking?: () => void;
  onClose: () => void;
  onSaved: () => void;
}

const inputClass = 'w-full min-w-0 rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100';
const formatTime = (value: string) => format(new Date(value), 'EEE d MMM, HH:mm');
type SaveResult = { block?: AircraftDowntime; conflicts?: AircraftDowntimeConflict[] };

export function AircraftDowntimeDialog({ selection, registration, types, onCreateBooking, onClose, onSaved }: AircraftDowntimeDialogProps) {
  const [label, setLabel] = useState(selection.block?.label ?? '');
  const [startsAt, setStartsAt] = useState(selection.start);
  const [endsAt, setEndsAt] = useState(selection.end);
  const [conflicts, setConflicts] = useState<AircraftDowntimeConflict[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirmRemoval, setConfirmRemoval] = useState(false);
  const [error, setError] = useState('');
  const options = Array.from(new Set([...(selection.block ? [selection.block.label] : []), ...types]));

  const resetFeedback = () => {
    setConflicts([]);
    setError('');
  };

  const save = async (acknowledged: AircraftDowntimeConflict[] = []) => {
    const start = localDateTimeInputToIso(startsAt);
    const end = localDateTimeInputToIso(endsAt);
    if (!start || !end || Date.parse(end) <= Date.parse(start) || !label) {
      setError('Choose a downtime type and an end time after the start time.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await supabase.rpc('save_aircraft_downtime', {
        p_aircraft_id: selection.aircraftId,
        p_starts_at: start,
        p_ends_at: end,
        p_label: label,
        p_id: selection.block?.id ?? null,
        p_expected_updated_at: selection.block?.updated_at ?? null,
        p_acknowledged_booking_ids: acknowledged.map(booking => booking.id),
      });
      if (result.error) {
        setError(result.error.message);
        return;
      }
      const data = result.data as SaveResult | null;
      if (data?.conflicts?.length) {
        setConflicts(data.conflicts);
        return;
      }
      if (!data?.block) {
        setError('The downtime could not be saved. Refresh the calendar and try again.');
        return;
      }
      toast.success(selection.block ? 'Aircraft downtime updated' : 'Aircraft downtime added');
      onSaved();
    } catch {
      setError('Could not reach the calendar. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!selection.block) return;
    setBusy(true);
    setError('');
    try {
      const { error: removalError } = await supabase.rpc('cancel_aircraft_downtime', {
        p_id: selection.block.id,
        p_expected_updated_at: selection.block.updated_at,
      });
      if (removalError) {
        setError(removalError.message);
        return;
      }
      toast.success('Aircraft downtime removed');
      onSaved();
    } catch {
      setError('Could not reach the calendar. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const startDate = new Date(selection.start);
  const endDate = new Date(selection.end);
  const endFormat = selection.start.slice(0, 10) === selection.end.slice(0, 10) ? 'HH:mm' : 'MMM d, HH:mm';
  const timeFields = (
    <div className="space-y-2">
      <label className="grid gap-1 text-sm font-medium text-gray-700 dark:text-slate-200">
        Starts
        <input className={inputClass} type="datetime-local" value={startsAt} onChange={event => { setStartsAt(event.target.value); resetFeedback(); }} />
      </label>
      <label className="grid gap-1 text-sm font-medium text-gray-700 dark:text-slate-200">
        Ends
        <input className={inputClass} type="datetime-local" value={endsAt} onChange={event => { setEndsAt(event.target.value); resetFeedback(); }} />
      </label>
    </div>
  );

  return (
    <CalendarTimeSlotDialog
      title={selection.block ? 'Edit aircraft downtime' : 'Aircraft Time Slot'}
      summary={`${registration} · ${format(startDate, 'MMM d, yyyy · HH:mm')} - ${format(endDate, endFormat)}`}
      onCreateBooking={selection.block ? undefined : onCreateBooking}
      bookingDescription="Book a student or pilot in this aircraft."
      onCancel={confirmRemoval ? () => setConfirmRemoval(false) : onClose}
      busy={busy}
    >
      <form className="space-y-3 rounded-md border border-gray-200 p-3 dark:border-slate-700" onSubmit={event => {
        event.preventDefault();
        if (!busy) void (confirmRemoval ? remove() : save(conflicts));
      }}>
        <fieldset disabled={busy || confirmRemoval} className="min-w-0 space-y-3">
          <label className="grid gap-2 text-sm font-medium text-gray-700 dark:text-slate-200">
            Downtime type
            <SearchableSelect aria-label="Downtime type" className={inputClass} value={label} onChange={event => { setLabel(event.target.value); resetFeedback(); }} required>
              <option value="">Choose a type</option>
              {options.map(option => <option key={option} value={option}>{option}</option>)}
            </SearchableSelect>
          </label>
          {selection.block ? timeFields : (
            <details>
              <summary className="cursor-pointer text-sm font-medium text-gray-700 dark:text-slate-200">Adjust downtime times</summary>
              <div className="mt-2">{timeFields}</div>
            </details>
          )}
        </fieldset>
        {conflicts.length > 0 && !confirmRemoval && (
          <section className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100" aria-label="Affected bookings">
            <p className="font-semibold">Review existing bookings before blocking this time</p>
            <ul className="mt-2 max-h-36 space-y-1 overflow-y-auto">
              {conflicts.map(booking => (
                <li key={booking.id}>
                  <Link to={'/calendar?bookingId=' + encodeURIComponent(booking.id)} target="_blank" rel="noopener noreferrer" className="underline">
                    {formatTime(booking.starts_at)} – {formatTime(booking.ends_at)}
                  </Link>
                </li>
              ))}
            </ul>
            <p className="mt-2">These bookings will stay on the calendar for staff to review.</p>
          </section>
        )}
        {confirmRemoval && <p role="status" className="text-sm text-slate-700 dark:text-slate-200">Remove this block from the calendar?</p>}
        {error && <p role="alert" className="text-sm font-medium text-red-700 dark:text-red-300">{error}</p>}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {selection.block && !confirmRemoval && (
            <button type="button" disabled={busy} onClick={() => setConfirmRemoval(true)} className="mr-auto px-2 py-2 text-sm font-semibold text-red-700 dark:text-red-300">
              Remove downtime
            </button>
          )}
          <button type="submit" formNoValidate={confirmRemoval} disabled={busy || (!label && !confirmRemoval)} className="min-h-11 flex-1 rounded-lg bg-gray-900 px-3 py-2 text-sm font-semibold text-white hover:bg-gray-800 disabled:opacity-50 dark:bg-slate-700 dark:hover:bg-slate-600">
            {busy ? 'Saving…' : confirmRemoval ? 'Confirm removal' : conflicts.length ? 'Block time anyway' : 'Save downtime'}
          </button>
        </div>
      </form>
    </CalendarTimeSlotDialog>
  );
}
