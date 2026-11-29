import { KeyboardDialogFrame } from '../common/KeyboardDialogFrame';
import { CancellationFeeDefinitions } from './CancellationFeeDefinitions';
import { bookingCancellationNoticeHours } from '../../utils/bookingCancellationNotice';
import { SearchableSelect } from '../common/SearchableSelect';
import { useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { AlertTriangle, Loader2, X } from 'lucide-react';
import type { Booking } from '../../types';
import type { BookingCancellationInput } from '../../hooks/useBookings';
import { useBookingCancellationReasons } from '../../hooks/useBookingCancellationReasons';
import { useBookingRulesSettings } from '../../hooks/useSettings';
import {
  getExpectedFutureOccurrenceCount,
  type RecurringBookingEditScope,
} from '../../utils/recurringBookingEdits';

interface BookingCancellationModalProps {
  booking: Booking;
  onClose: () => void;
  onConfirm: (input: BookingCancellationInput) => Promise<void> | void;
}

export const BookingCancellationModal = ({ booking, onClose, onConfirm }: BookingCancellationModalProps) => {
  const { reasons, loading, error: reasonsError, refetch: refetchReasons } = useBookingCancellationReasons();
  const { settings, loading: rulesLoading, error: rulesError, refetch: refetchRules } = useBookingRulesSettings();
  const [reasonId, setReasonId] = useState('');
  const [notes, setNotes] = useState('');
  const [showOptionalDetails, setShowOptionalDetails] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [quoteAttempt, setQuoteAttempt] = useState(0);
  const submittingRef = useRef(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    dialogRef.current?.focus();
    return () => { document.documentElement.style.overflow = overflow; previous?.focus(); };
  }, []);
  const [recurringScope, setRecurringScope] = useState<RecurringBookingEditScope>('single');
  const [submitting, setSubmitting] = useState(false);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const noShowAvailable = Number.isFinite(booking.endTime.getTime()) && now >= booking.endTime.getTime();


  const noticeLabel = booking.instructorId ? 'Instructor booking' : 'Private / solo flight';
  const rulesUnavailable = rulesLoading || Boolean(rulesError) || !settings;
  const noticeHours = bookingCancellationNoticeHours(booking, settings);
  const insideNoticePeriod = Boolean(
    settings?.enforce_cancellation_notice &&
    booking.startTime.getTime() < now + noticeHours * 60 * 60 * 1000
  );
  const activeReasons = useMemo(() => reasons.filter(reason => reason.isActive), [reasons]);
  const selectedReason = activeReasons.find(reason => reason.id === reasonId);
  const needsNotes = selectedReason?.name.toLowerCase() === 'other';
  const [feeQuote, setFeeQuote] = useState<{ amount: number; basis: string; percentage?: number; baseAmount?: number; durationHours?: number; unitRate?: number; chargeType?: string } | null>(null);
  const [quoteError, setQuoteError] = useState('');
  const [quoting, setQuoting] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setFeeQuote(null);
    setQuoteError('');
    if (!reasonId || !insideNoticePeriod || selectedReason?.feeType === 'none' || (selectedReason?.feeType === 'no_show' && !noShowAvailable)) { setQuoting(false); return; }
    setQuoting(true);
    void supabase.rpc('quote_booking_cancellation_fee', { p_booking_id: booking.id, p_reason_id: reasonId }).then(({ data, error }) => {
      if (cancelled) return;
      if (error) setQuoteError(error.message || 'The cancellation fee could not be calculated.');
      else setFeeQuote(data);
      setQuoting(false);
    }, () => { if (!cancelled) { setQuoteError('The cancellation fee could not be calculated. Please try again.'); setQuoting(false); } });
    return () => { cancelled = true; };
  }, [booking.id, reasonId, insideNoticePeriod, selectedReason?.feeType, noShowAvailable, quoteAttempt]);
  const feeNotReady = insideNoticePeriod && Boolean(selectedReason && selectedReason.feeType !== 'none') && (quoting || Boolean(quoteError) || !feeQuote);

  const isRecurringBooking = Boolean(booking.recurrenceSeriesId);
  const futureOccurrenceCount = getExpectedFutureOccurrenceCount(booking);

  const showDetails = insideNoticePeriod || showOptionalDetails;
  const reasonsUnavailable = (insideNoticePeriod || Boolean(reasonId)) && (loading || Boolean(reasonsError));
  const blockedReason = rulesUnavailable ? 'Wait for the cancellation rules to load, or retry above.'
    : reasonsUnavailable ? 'Wait for cancellation reasons to load, or retry above.'
    : insideNoticePeriod && !activeReasons.length ? 'No cancellation reasons are enabled. Contact club staff to complete this cancellation.'
    : reasonId && !selectedReason ? 'Choose an available cancellation reason.'
    : insideNoticePeriod && !reasonId ? 'Select a reason to continue.'
    : needsNotes && !notes.trim() ? 'Add a short explanation for Other.'
    : selectedReason?.feeType === 'no_show' && !noShowAvailable ? 'No-show is only available after the booking ends.'
    : feeNotReady ? 'Wait for the fee estimate, or retry above.' : '';
  const submit = async () => {
    if (submittingRef.current || blockedReason) return;
    if (selectedReason?.feeType === 'no_show' && Date.now() < booking.endTime.getTime()) return;
    if (insideNoticePeriod && !reasonId) return;
    if (needsNotes && !notes.trim()) return;
    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError('');
    try {
      await onConfirm({
        reasonId: reasonId || undefined,
        notes: notes.trim() || undefined,
        recurringScope: isRecurringBooking ? recurringScope : 'single',
      });
    } catch (error) {
      setSubmitError((error as { message?: string })?.message || 'Cancellation could not be completed. Your selections have been kept; please try again.');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <KeyboardDialogFrame className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-2 sm:p-4">
      <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="cancel-booking-title" onKeyDown={event => {
        if (document.querySelector('[role="listbox"]')) return;
        if (event.key === 'Escape' && !submittingRef.current) { event.preventDefault(); onClose(); }
        if (event.key === 'Tab') {
          const fields = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),summary,[tabindex="0"]') || []).filter(el => el.getClientRects().length);
          const first = fields[0], last = fields[fields.length - 1];
          if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) { event.preventDefault(); last?.focus(); }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
        }
      }} className="flex max-h-full w-full max-w-md flex-col overflow-hidden rounded-xl border border-gray-200 bg-white shadow-2xl outline-none dark:border-[#363b45] dark:bg-[#171a21]">
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-gray-200 px-5 py-4 dark:border-[#363b45]">
          <div>
            <h2 id="cancel-booking-title" className="text-lg font-semibold text-gray-900 dark:text-gray-100">Cancel booking</h2>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              {booking.startTime.toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Australia/Sydney' })} – {booking.endTime.toLocaleTimeString('en-AU', { timeStyle: 'short', timeZone: 'Australia/Sydney' })}
            </p>
            {(booking.hirerName || booking.guestName) && <p className="mt-1 text-sm font-medium text-gray-800 dark:text-gray-200">{booking.hirerName || booking.guestName}</p>}
          </div>
          <button type="button" onClick={onClose} disabled={submitting} className="rounded-md p-1.5 text-gray-500 hover:bg-gray-100 dark:hover:bg-[#262b33]" aria-label="Close"><X className="h-5 w-5" /></button>
        </div>

        <div className="min-h-0 overflow-y-auto p-4 sm:p-5"><fieldset disabled={submitting} className="min-w-0 space-y-4">
          {isRecurringBooking && (
            <fieldset className="rounded-xl border border-blue-200 bg-blue-50/70 p-3 dark:border-blue-800/70 dark:bg-blue-950/30">
              <legend className="px-1 text-xs font-bold text-blue-950 dark:text-blue-100">Apply cancellation to</legend>
              <div className="mt-1 grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setRecurringScope('single')}
                  aria-pressed={recurringScope === 'single'}
                  className={`min-h-12 rounded-lg border px-3 py-2 text-left text-sm font-semibold transition-colors ${
                    recurringScope === 'single'
                      ? 'border-blue-600 bg-white text-blue-900 shadow-sm dark:bg-blue-950 dark:text-blue-100'
                      : 'border-blue-200 bg-blue-50 text-blue-800 hover:bg-white dark:border-blue-800 dark:bg-blue-950/20 dark:text-blue-200'
                  }`}
                >
                  This booking only
                </button>
                <button
                  type="button"
                  onClick={() => setRecurringScope('future')}
                  aria-pressed={recurringScope === 'future'}
                  className={`min-h-12 rounded-lg border px-3 py-2 text-left text-sm font-semibold transition-colors ${
                    recurringScope === 'future'
                      ? 'border-blue-600 bg-white text-blue-900 shadow-sm dark:bg-blue-950 dark:text-blue-100'
                      : 'border-blue-200 bg-blue-50 text-blue-800 hover:bg-white dark:border-blue-800 dark:bg-blue-950/20 dark:text-blue-200'
                  }`}
                >
                  This and all future
                </button>
              </div>
              <p className="mt-2 text-xs leading-5 text-blue-800 dark:text-blue-200">
                {recurringScope === 'future'
                  ? `Cancels up to ${futureOccurrenceCount || 'all remaining'} active bookings from this point. Earlier, completed and already-cancelled bookings stay unchanged.`
                  : 'Only this occurrence will be cancelled. The rest of the series stays unchanged.'}
              </p>
            </fieldset>
          )}

          {rulesLoading ? <p role="status" className="flex items-center gap-2 text-sm text-gray-600"><Loader2 className="h-4 w-4 animate-spin" />Checking cancellation notice…</p>
            : rulesError || !settings ? <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">Cancellation rules could not be loaded. <button type="button" onClick={() => void refetchRules()} className="font-semibold underline">Try again</button></div>
            : <div className={`rounded-lg border p-3 text-sm ${insideNoticePeriod ? 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-100' : 'border-blue-200 bg-blue-50 text-blue-950 dark:border-blue-800 dark:bg-blue-950/30 dark:text-blue-100'}`}>
              <p className="font-semibold">{noticeLabel} cancellation notice: {noticeHours} {noticeHours === 1 ? 'hour' : 'hours'}</p>
              {!settings.enforce_cancellation_notice
                ? <p className="mt-2">Cancellation notice enforcement is currently off.</p>
                : insideNoticePeriod
                  ? <p className="mt-2 flex items-start gap-2"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />Inside the notice period. Select a reason so the correct fee outcome is recorded.</p>
                  : <p className="mt-2">{noticeHours === 0 ? 'No advance cancellation notice is required.' : 'Outside the notice period. No late-cancellation fee applies to this booking.'}</p>}
              {recurringScope === 'future' && <p className="mt-2 text-xs">Each occurrence is assessed separately: instructor bookings {bookingCancellationNoticeHours({ instructorId: 'assigned' }, settings)} hours; private / solo flights {bookingCancellationNoticeHours({}, settings)} hours.</p>}
            </div>}
          {reasonsError && <p role="alert" className="text-sm text-red-700">Cancellation reasons could not be loaded. <button type="button" onClick={() => void refetchReasons()} className="underline">Try again</button></p>}

          {!insideNoticePeriod && <button type="button" onClick={() => setShowOptionalDetails(value => !value)} aria-expanded={showDetails} className="min-h-11 text-sm font-semibold text-blue-700 underline">{showDetails ? 'Hide optional details' : 'Add a reason or notes (optional)'}</button>}
          {showDetails && <div className="space-y-4">
          <div>
            <label htmlFor="cancellation-reason" className="mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-200">
              Cancellation reason {insideNoticePeriod && <span className="text-red-500">*</span>}
            </label>
            <SearchableSelect id="cancellation-reason" aria-label="Cancellation reason" value={reasonId} onChange={(event) => setReasonId(event.target.value)} disabled={loading} className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-gray-900 dark:border-[#454b56] dark:bg-[#10131a] dark:text-gray-100">
              <option value="">{loading ? 'Loading reasons...' : 'Select a reason'}</option>
              {activeReasons.map(reason => <option key={reason.id} value={reason.id} disabled={reason.feeType === 'no_show' && !noShowAvailable}>{reason.name}{reason.feeType === 'no_show' && !noShowAvailable ? ' — available after booking ends' : ''}</option>)}
            </SearchableSelect>
            {selectedReason?.description && <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{selectedReason.description}</p>}
          </div>

          {!noShowAvailable && <p className="text-xs text-gray-600 dark:text-gray-300">No-show is available after this booking ends at {booking.endTime.toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Australia/Sydney' })}.</p>}
          {recurringScope === 'future' && selectedReason?.feeType === 'no_show' && <p className="text-xs text-amber-800 dark:text-amber-200">Every selected occurrence must have ended before it can be marked as a no-show. Use “This booking only” to record this session.</p>}


          {quoting && <p role="status" className="text-sm text-gray-600">Calculating cancellation fee…</p>}
          {quoteError && <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{quoteError} <button type="button" onClick={() => setQuoteAttempt(attempt => attempt + 1)} className="font-semibold underline">Retry fee estimate</button></p>}
          {feeQuote && insideNoticePeriod && <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-800/70 dark:bg-red-950/30 dark:text-red-100">
            <p className="font-semibold">Cancellation fee for admin review: ${Number(feeQuote.amount).toFixed(2)}</p>
            <p className="mt-1">{feeQuote.basis}</p>
            {feeQuote.percentage != null && <p className="mt-1 text-xs">{feeQuote.chargeType === 'flat' ? 'Flat charge' : `${Number(feeQuote.durationHours).toFixed(2)} booked hours × $${Number(feeQuote.unitRate).toFixed(2)}/hour`}, including any configured surcharges:  ${Number(feeQuote.baseAmount).toFixed(2)} × {feeQuote.percentage}%.</p>}
            <p className="mt-1 text-xs">Recorded for review; no payment is taken here.{recurringScope === 'future' ? ' This estimate is for the selected booking; later occurrences are calculated individually.' : ''}</p>
          </div>}

          <div>
            <label htmlFor="cancellation-notes" className="mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-200">Notes {needsNotes && <span className="text-red-500">*</span>}</label>
            <textarea id="cancellation-notes" value={notes} onChange={(event) => setNotes(event.target.value)} rows={3} placeholder={needsNotes ? "Briefly explain the cancellation" : "Optional details"} className="w-full resize-none rounded-md border border-gray-300 bg-white px-3 py-2 text-gray-900 dark:border-[#454b56] dark:bg-[#10131a] dark:text-gray-100" />
          </div>
          </div>}
          <details className="text-xs text-gray-600 dark:text-gray-300"><summary className="cursor-pointer py-2 font-semibold">Late cancellation and no-show rules</summary><CancellationFeeDefinitions /></details>
          {submitError && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{submitError}</p>}
        </fieldset></div>

        {blockedReason && <p role="status" className="px-4 pb-2 text-xs text-gray-600 dark:text-gray-300">{blockedReason}</p>}
        <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-gray-200 bg-gray-50 px-5 py-4 dark:border-[#363b45] dark:bg-[#12151b]">
          <button type="button" onClick={onClose} disabled={submitting} className="rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100 disabled:opacity-50 dark:border-[#454b56] dark:bg-[#171a21] dark:text-gray-200">Keep booking</button>
          <button type="button" onClick={submit} disabled={submitting || Boolean(blockedReason)} className="inline-flex items-center gap-2 rounded-md bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50">
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            {submitting ? 'Cancelling…' : recurringScope === 'future' && isRecurringBooking ? 'Cancel selected series' : 'Confirm cancellation'}
          </button>
        </div>
      </div>
    </KeyboardDialogFrame>
  );
};
