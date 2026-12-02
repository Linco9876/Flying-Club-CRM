import { useState } from 'react';
import { format } from 'date-fns';
import { CalendarPlus, Wrench, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import type { AircraftDowntime, AircraftDowntimeConflict } from '../../lib/aircraftDowntime';
import { localDateTimeInputToIso } from '../../utils/logDateTime';
import { KeyboardDialogFrame } from '../common/KeyboardDialogFrame';
import { SearchableSelect } from '../common/SearchableSelect';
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

const inputClass = 'w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100';
const formatTime = (value: string) => format(new Date(value), 'EEE d MMM, HH:mm');
type SaveResult = { block?: AircraftDowntime; conflicts?: AircraftDowntimeConflict[] };

export function AircraftDowntimeDialog({ selection, registration, types, onCreateBooking, onClose, onSaved }: AircraftDowntimeDialogProps) {
  const [showDowntime, setShowDowntime] = useState(Boolean(selection.block));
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

  return (
    <KeyboardDialogFrame className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/45 p-4">
      <section role="dialog" aria-modal="true" aria-labelledby="aircraft-downtime-heading"
        onKeyDown={event => {
          if (busy || event.key !== 'Escape' || event.defaultPrevented) return;
          event.stopPropagation();
          onClose();
        }}
        className="max-h-[calc(var(--keyboard-dialog-height)-2rem)] w-full max-w-lg overflow-y-auto rounded-2xl bg-white shadow-xl dark:bg-slate-900">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4 dark:border-slate-700">
          <div>
            <h2 id="aircraft-downtime-heading" className="text-lg font-semibold text-slate-900 dark:text-white">
              {selection.block ? 'Edit aircraft downtime' : 'Aircraft time slot'}
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{registration} · {formatTime(selection.start)} – {formatTime(selection.end)}</p>
          </div>
          <button type="button" autoFocus aria-label="Close aircraft time slot" disabled={busy} onClick={onClose}
            className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800">
            <X className="h-5 w-5" />
          </button>
        </div>

        {!showDowntime ? (
          <div className="grid gap-3 p-5 sm:grid-cols-2">
            <button type="button" onClick={onCreateBooking} className="flex min-h-12 items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3 font-semibold text-blue-800 dark:border-blue-600 dark:bg-blue-950 dark:text-blue-200">
              <CalendarPlus className="h-5 w-5" /> Create booking
            </button>
            <button type="button" onClick={() => setShowDowntime(true)} className="flex min-h-12 items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 font-semibold text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200">
              <Wrench className="h-5 w-5" /> Downtime
            </button>
          </div>
        ) : (
          <form className="space-y-4 p-5" onSubmit={event => {
            event.preventDefault();
            if (!busy) void (confirmRemoval ? remove() : save(conflicts));
          }}>
            <fieldset disabled={busy} className="space-y-3">
              <label className="grid gap-1 text-sm font-medium text-slate-700 dark:text-slate-200">
                Downtime type
                <SearchableSelect className={inputClass} value={label} onChange={event => { setLabel(event.target.value); resetFeedback(); }} required>
                  <option value="">Choose a type</option>
                  {options.map(option => <option key={option} value={option}>{option}</option>)}
                </SearchableSelect>
              </label>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="grid min-w-0 gap-1 text-sm font-medium text-slate-700 dark:text-slate-200">
                  Starts
                  <input className={inputClass} type="datetime-local" value={startsAt} required onChange={event => { setStartsAt(event.target.value); resetFeedback(); }} />
                </label>
                <label className="grid min-w-0 gap-1 text-sm font-medium text-slate-700 dark:text-slate-200">
                  Ends
                  <input className={inputClass} type="datetime-local" value={endsAt} required onChange={event => { setEndsAt(event.target.value); resetFeedback(); }} />
                </label>
              </div>
            </fieldset>
            {conflicts.length > 0 && !confirmRemoval && (
              <section className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100" aria-label="Affected bookings">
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
              <button type="button" disabled={busy} onClick={confirmRemoval ? () => setConfirmRemoval(false) : onClose} className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold dark:border-slate-600 dark:text-slate-100">
                Cancel
              </button>
              <button type="submit" formNoValidate={confirmRemoval} disabled={busy || (!label && !confirmRemoval)} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                {busy ? 'Saving…' : confirmRemoval ? 'Confirm removal' : conflicts.length ? 'Block time anyway' : 'Save downtime'}
              </button>
            </div>
          </form>
        )}
      </section>
    </KeyboardDialogFrame>
  );
}
