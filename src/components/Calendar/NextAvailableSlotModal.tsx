import { useEffect, useRef, useState } from 'react';
import { format } from 'date-fns';
import { ArrowRight, Clock, Loader2, Plane, Search, User, X } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import type { OrganisationLocation } from '../../hooks/useOrganisationLocations';
import { useKeyboardDialog } from '../../hooks/useKeyboardDialog';
import { BookingReadiness, useBookingReadiness } from '../Bookings/BookingReadiness';
import { SearchableSelect } from '../common/SearchableSelect';

export interface NextAvailableSlot {
  slot_start: string;
  slot_end: string;
  aircraft_id: string;
  aircraft_registration: string;
  aircraft_description: string;
  instructor_id?: string;
  instructor_name?: string;
  location_id: string;
  location_name: string;
}

interface NextAvailableSlotModalProps {
  initialDate: Date;
  aircraft: Array<{ id: string; registration: string; make?: string; model?: string }>;
  instructors: Array<{ id: string; name: string }>;
  locations: OrganisationLocation[];
  primaryLocation: OrganisationLocation | null;
  pilotId?: string;
  allowSolo: boolean;
  studentBooking: boolean;
  onClose: () => void;
  onSelect: (slot: NextAvailableSlot) => void;
}

const inputClass = 'mt-1.5 min-h-11 min-w-0 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-base text-slate-950 sm:text-sm dark:border-slate-600 dark:bg-slate-950 dark:text-white';
const modeClass = 'flex min-h-12 flex-1 items-center justify-center gap-2 rounded-lg px-3 text-sm font-semibold focus-visible:outline focus-visible:outline-blue-500';

const startingTime = (date: Date) => {
  const now = new Date(Math.ceil(Date.now() / (15 * 60 * 1000)) * (15 * 60 * 1000));
  const requested = new Date(date);
  requested.setHours(9, 0, 0, 0);
  return requested > now ? requested : now;
};

export function NextAvailableSlotModal({
  initialDate, aircraft, instructors, locations, primaryLocation, pilotId, allowSolo, studentBooking, onClose, onSelect,
}: NextAvailableSlotModalProps) {
  const [from, setFrom] = useState(() => ({
    date: format(startingTime(initialDate), 'yyyy-MM-dd'),
    time: format(startingTime(initialDate), 'HH:mm'),
  }));
  const [duration, setDuration] = useState(120);
  const [solo, setSolo] = useState(false);
  const [aircraftId, setAircraftId] = useState('');
  const [instructorId, setInstructorId] = useState('');
  const [locationId, setLocationId] = useState('');
  const [results, setResults] = useState<{ key: string; slots: NextAvailableSlot[] }>();
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [submittedKey, setSubmittedKey] = useState('');
  const request = useRef<AbortController>();
  const close = useRef<HTMLButtonElement>(null);
  const dialog = useKeyboardDialog();
  const effectiveLocationId = locationId || primaryLocation?.id || locations[0]?.id || '';
  const key = [solo, from.date, from.time, duration, aircraftId, solo ? '' : instructorId, effectiveLocationId].join('|');
  const after = new Date(`${from.date}T${from.time}:00`);
  const validAfter = Number.isFinite(after.getTime());
  const slots = results?.key === key ? results.slots : [];
  const eligibility = useBookingReadiness({
    enabled: Boolean(aircraftId && (solo || instructorId) && validAfter),
    pilotId,
    aircraftId,
    instructorId: solo ? undefined : instructorId,
    start: validAfter ? after.toISOString() : undefined,
    end: validAfter ? new Date(after.getTime() + duration * 60000).toISOString() : undefined,
  });

  useEffect(() => {
    const prior = document.activeElement;
    close.current?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      request.current?.abort();
      document.body.style.overflow = overflow;
      if (prior instanceof HTMLElement && prior.isConnected) prior.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const search = async () => {
    if (searching || !validAfter || (solo && !aircraftId)) return;
    const controller = new AbortController();
    request.current = controller;
    setSearching(true);
    setSearched(true);
    setSubmittedKey(key);
    setSearchError('');
    const started = performance.now();
    try {
      const response = solo
        ? await supabase.rpc('find_next_solo_slots', {
          p_after: after.toISOString(), p_duration_minutes: duration, p_aircraft_id: aircraftId,
          p_location_id: effectiveLocationId || null, p_search_days: 30,
        }).abortSignal(controller.signal)
        : await supabase.rpc('find_next_available_slots', {
          p_after: after.toISOString(), p_duration_minutes: duration, p_search_days: 30,
          p_aircraft_ids: aircraftId ? [aircraftId] : null, p_instructor_ids: instructorId ? [instructorId] : null,
          p_location_id: effectiveLocationId || null, p_limit: 10,
        }).abortSignal(controller.signal);
      if (controller.signal.aborted) return;
      if (response.error) throw response.error;
      setResults({ key, slots: response.data || [] });
      performance.measure('bfc.calendar.availability', { start: started, end: performance.now() });
    } catch (failure) {
      if (controller.signal.aborted) return;
      const errorCode = (failure as { code?: string })?.code;
      setSearchError(errorCode === '57014'
        ? 'The search took too long. Choose a specific aircraft or instructor and try again.'
        : 'Availability couldn’t load. Check your connection and try again.');
    } finally {
      if (!controller.signal.aborted) setSearching(false);
    }
  };

  return (
    <div ref={dialog.ref} style={dialog.style} className="fixed inset-0 z-[75] flex items-end justify-center bg-slate-950/55 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="next-slot-title">
      <form onSubmit={event => { event.preventDefault(); void search(); }} className="flex max-h-full min-w-0 w-full max-w-xl flex-col overflow-hidden rounded-t-2xl border border-slate-200 bg-white shadow-2xl sm:max-h-[92dvh] sm:rounded-2xl dark:border-slate-700 dark:bg-slate-900">
        <header className="flex shrink-0 items-center gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-700 sm:px-5">
          <span className="rounded-xl bg-blue-100 p-2 text-blue-700 dark:bg-blue-950 dark:text-blue-300"><Search className="size-5" aria-hidden="true" /></span>
          <h2 id="next-slot-title" className="flex-1 text-lg font-bold text-slate-950 dark:text-white">Find next available</h2>
          <button ref={close} type="button" onClick={onClose} aria-label="Close availability finder" className="grid size-11 shrink-0 place-items-center rounded-xl text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"><X className="size-5" /></button>
        </header>

        <div className="min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5">
          {allowSolo && (
            <div className="mb-4 flex gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800" aria-label="Flight type">
              <button type="button" aria-pressed={!solo} onClick={() => setSolo(false)} className={`${modeClass} ${!solo ? 'bg-white text-blue-800 shadow-sm dark:bg-slate-950 dark:text-blue-300' : 'text-slate-700 dark:text-slate-200'}`}><User className="size-4 shrink-0" />With instructor</button>
              <button type="button" aria-pressed={solo} onClick={() => setSolo(true)} className={`${modeClass} ${solo ? 'bg-white text-blue-800 shadow-sm dark:bg-slate-950 dark:text-blue-300' : 'text-slate-700 dark:text-slate-200'}`}><Plane className="size-4 shrink-0" />Solo hire</button>
            </div>
          )}
          {studentBooking && <p className="mb-4 rounded-xl bg-blue-50 px-3 py-2 text-sm text-blue-900 dark:bg-blue-950/40 dark:text-blue-200">Your selected time is held while your instructor reviews the booking.</p>}
          <div className="grid gap-x-3 gap-y-3 text-sm font-medium text-slate-700 min-[360px]:grid-cols-[repeat(2,minmax(0,1fr))] dark:text-slate-200">
            <label className="min-w-0">From date
              <input type="date" required value={from.date} onChange={event => setFrom(previous => ({ ...previous, date: event.target.value }))} className={inputClass} />
            </label>
            <label className="min-w-0">Earliest time
              <input type="time" required step="900" value={from.time} onChange={event => setFrom(previous => ({ ...previous, time: event.target.value }))} className={inputClass} />
            </label>
            <label className="min-w-0">Aircraft
              <SearchableSelect value={aircraftId} onChange={event => setAircraftId(event.target.value)} className={inputClass}>
                <option value="">{solo ? 'Choose aircraft' : 'Any aircraft'}</option>
                {aircraft.map(item => <option key={item.id} value={item.id}>{item.registration} · {[item.make, item.model].filter(Boolean).join(' ')}</option>)}
              </SearchableSelect>
            </label>
            <label className="min-w-0">Duration
              <SearchableSelect value={duration} onChange={event => setDuration(Number(event.target.value))} className={inputClass}>
                {[30, 45, 60, 90, 120, 150, 180, 240].map(minutes => <option key={minutes} value={minutes}>{minutes} min</option>)}
              </SearchableSelect>
            </label>
            {!solo && <label className="col-span-full min-w-0 sm:col-span-1">Instructor
              <SearchableSelect value={instructorId} onChange={event => setInstructorId(event.target.value)} className={inputClass}>
                <option value="">Any rostered instructor</option>
                {instructors.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </SearchableSelect>
            </label>}
            {locations.length > 1 && <label className="col-span-full min-w-0 sm:col-span-1">Location
              <SearchableSelect value={effectiveLocationId} onChange={event => setLocationId(event.target.value)} className={inputClass}>
                {locations.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </SearchableSelect>
            </label>}
          </div>
          {(eligibility.loading || eligibility.result) && <div className="mt-4"><BookingReadiness {...eligibility} pilotId={pilotId} ownBooking /></div>}
          {solo && !aircraftId && <p className="mt-3 text-xs text-slate-600 dark:text-slate-300">Choose an aircraft to check your solo eligibility and find a time.</p>}

          <div className="mt-4 space-y-2" aria-live="polite" aria-busy={searching}>
            {submittedKey === key && searchError && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-900 dark:bg-red-950/40 dark:text-red-200">{searchError}</p>}
            {submittedKey === key && !searching && searched && !searchError && slots.length === 0 && <p className="rounded-xl bg-slate-100 p-3 text-sm text-slate-700 dark:bg-slate-800 dark:text-slate-200">
              No matching times in the next 30 days. Try another aircraft, instructor or duration.
            </p>}
            {slots.length > 0 && <h3 className="text-sm font-semibold text-slate-950 dark:text-white">Available times</h3>}
            {slots.map(slot => {
              const start = new Date(slot.slot_start);
              const end = new Date(slot.slot_end);
              return <button key={`${slot.slot_start}:${slot.aircraft_id}:${slot.instructor_id || 'solo'}`} type="button" onClick={() => onSelect(slot)}
                className="flex min-h-14 w-full items-center gap-3 rounded-xl border border-slate-200 px-3 py-2 text-left hover:border-blue-400 hover:bg-blue-50 focus-visible:outline focus-visible:outline-blue-500 dark:border-slate-700 dark:hover:bg-blue-950/40">
                <Clock className="size-4 shrink-0 text-blue-700 dark:text-blue-300" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-slate-950 dark:text-white">{format(start, 'EEE d MMM · h:mm a')}–{format(end, 'h:mm a')}</span>
                  <span className="block text-xs text-slate-600 dark:text-slate-300">{[slot.aircraft_registration, slot.instructor_name || 'Solo hire', slot.location_name].filter(Boolean).join(' · ')}</span>
                </span>
                <ArrowRight className="size-4 shrink-0 text-blue-700 dark:text-blue-300" aria-hidden="true" />
              </button>;
            })}
          </div>
        </div>
        <div className="shrink-0 border-t border-slate-200 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] dark:border-slate-700 sm:px-5">
          <button type="submit" disabled={searching || !validAfter || (solo && !aircraftId)} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 text-sm font-bold text-white hover:bg-blue-800 disabled:opacity-60">
            {searching ? <Loader2 className="size-4 animate-spin" /> : <Search className="size-4" />}{searching ? 'Searching…' : searchError && key === submittedKey ? 'Retry search' : 'Search next 30 days'}
          </button>
        </div>
      </form>
    </div>
  );
}
