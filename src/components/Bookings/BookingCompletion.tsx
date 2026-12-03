import { useEffect, useState } from 'react';
import { Check, ChevronRight, Circle, ClipboardCheck } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { supabase } from '../../lib/supabase';
import type { Booking } from '../../types';
import { openOutstandingRecordPopup } from '../../utils/outstandingRecordPopup';

type Completion =
  | { state: 'not_required' }
  | { state: 'recorded' }
  | { state: 'due'; logId: string; instructorId: string }
  | { state: 'saved'; venue: 'training' | 'review'; recordId: string; acknowledgement: 'due' | 'acknowledged' | 'not_required' };

async function readCompletion(booking: Booking, ground: boolean, signal: AbortSignal): Promise<Completion> {
  if (booking.isGuestBooking && !booking.casualContactId) return { state: 'not_required' };
  const logs = await supabase.from(ground ? 'ground_session_logs' : 'flight_logs')
    .select('id,training_record_status,student_id,instructor_id')
    .eq('booking_id', booking.id).abortSignal(signal).maybeSingle();
  if (logs.error) throw logs.error;
  const log = logs.data;
  if (!log) throw new Error('Booking log is not available yet');
  const recordFilters = ground ? `ground_session_log_id.eq.${log.id}` : `flight_log_id.eq.${log.id},booking_id.eq.${booking.id}`;
  const lessons = supabase.from('training_records').select('id,status,student_ack,flight_review_record_id,course:course_id(requires_student_acknowledgement)')
    .or(recordFilters).in('status', ['submitted', 'locked'])
    .order('created_at', { ascending: false }).limit(1).abortSignal(signal).maybeSingle();
  const reviews = !ground ? supabase.from('flight_review_records')
    .select('id,candidate_ack,requires_ack:template_snapshot->review_configuration->>candidate_ack_required')
    .or(`flight_log_id.eq.${log.id},booking_id.eq.${booking.id}`).in('status', ['completed', 'further_training_required'])
    .order('review_date', { ascending: false }).limit(1).abortSignal(signal).maybeSingle()
    : Promise.resolve({ data: null, error: null });
  const [lesson, review] = await Promise.all([lessons, reviews]);
  if (lesson.error || review.error) throw lesson.error || review.error;
  if (review.data) return {
    state: 'saved', venue: 'review', recordId: review.data.id,
    acknowledgement: review.data.candidate_ack ? 'acknowledged' : review.data.requires_ack === 'true' ? 'due' : 'not_required',
  };
  if (lesson.data && !lesson.data.flight_review_record_id) {
    const course = lesson.data.course as unknown as { requires_student_acknowledgement?: boolean } | null;
    return {
      state: 'saved',
      venue: 'training',
      recordId: lesson.data.id,
      acknowledgement: lesson.data.student_ack ? 'acknowledged'
        : lesson.data.status === 'submitted' && course?.requires_student_acknowledgement !== false ? 'due' : 'not_required',
    };
  }
  if (log.training_record_status === 'dismissed' || !log.instructor_id || !log.student_id) return { state: 'not_required' };
  if (log.training_record_status === 'recorded') return { state: 'recorded' };
  return { state: 'due', logId: log.id, instructorId: log.instructor_id };
}

export function BookingCompletion({
  booking, logSaved, staff, ownBooking, openAction,
}: {
  booking: Booking;
  logSaved: boolean;
  staff: boolean;
  ownBooking: boolean;
  openAction: (action: () => void) => void;
}) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const ground = booking.bookingKind === 'ground';
  const [completion, setCompletion] = useState<Completion>();
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!logSaved) return;
    const controller = new AbortController();
    setError(false);
    void readCompletion(booking, ground, controller.signal).then(result => {
      if (!controller.signal.aborted) setCompletion(result);
    }).catch(() => {
      if (!controller.signal.aborted) setError(true);
    });
    return () => controller.abort();
  }, [booking, ground, logSaved, attempt]);

  const saved = completion?.state === 'saved' ? completion : undefined;
  const roles = user?.roles?.length ? user.roles : [user?.role];
  const mayOpenDraft = completion?.state === 'due' && staff
    && (completion.instructorId === user?.id || roles.some(role => role === 'admin' || role === 'cfi'));
  const candidateId = booking.studentId || booking.pilotId;
  const recordRoute = saved?.venue === 'review'
    ? `tab=training&subtab=reviews&reviewId=${saved.recordId}`
    : `tab=training&recordId=${saved?.recordId || ''}`;
  const recordPath = candidateId && (ownBooking || staff)
    ? `${ownBooking ? '/pilot-file' : `/students/${candidateId}`}?${recordRoute}`
    : undefined;
  return (
    <section aria-label="Post-flight checklist" className="mx-2 mb-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-950 dark:text-white"><ClipboardCheck className="size-4 text-blue-700 dark:text-blue-300" aria-hidden="true" />{ground ? 'After the session' : 'After the flight'}</h3>
      <ul className="mt-2 space-y-1.5">
        <li className="flex items-center gap-2">
          {logSaved ? <Check aria-hidden="true" className="size-3.5 text-emerald-700 dark:text-emerald-300" /> : <Circle aria-hidden="true" className="size-3.5 text-slate-500" />}
          {ground ? 'Session log' : 'Flight log'} <span className="ml-auto font-semibold">{logSaved ? 'Saved' : 'Due'}</span>
        </li>
        {logSaved && (
          <li className="flex items-center gap-2">
            {saved || completion?.state === 'recorded' ? <Check aria-hidden="true" className="size-3.5 text-emerald-700 dark:text-emerald-300" /> : <Circle aria-hidden="true" className="size-3.5 text-slate-500" />}
            {saved?.venue === 'review' ? 'Review or test' : 'Training record'}
            <span className="ml-auto text-right font-semibold">{error ? 'Unavailable' : saved || completion?.state === 'recorded' ? 'Saved' : completion?.state === 'due' ? 'Due' : completion?.state === 'not_required' ? 'No action' : 'Checking…'}</span>
          </li>
        )}
        {saved && <li className="flex items-center gap-2">
          {saved.acknowledgement === 'acknowledged' ? <Check aria-hidden="true" className="size-3.5 text-emerald-700 dark:text-emerald-300" /> : <Circle aria-hidden="true" className="size-3.5 text-slate-500" />}
          Acknowledgement <span className="ml-auto text-right font-semibold">{saved.acknowledgement === 'due' ? ownBooking ? 'To acknowledge' : 'Waiting on pilot' : saved.acknowledgement === 'acknowledged' ? 'Acknowledged' : 'No action'}</span>
        </li>}
      </ul>
      {error && <button type="button" onClick={() => setAttempt(value => value + 1)} className="mt-1 min-h-10 font-semibold text-blue-700 underline dark:text-blue-300">Retry record check</button>}
      {mayOpenDraft && completion?.state === 'due' && <button type="button" onClick={() => openAction(() => openOutstandingRecordPopup(ground ? { groundSessionLogId: completion.logId } : { flightLogId: completion.logId }))}
        className="mt-2 flex min-h-10 w-full items-center justify-between gap-2 rounded-lg bg-blue-700 px-3 font-semibold text-white hover:bg-blue-800">
        Open record or draft <ChevronRight aria-hidden="true" className="size-4" />
      </button>}
      {saved && recordPath && <button type="button" onClick={() => openAction(() => navigate(recordPath))}
        className="mt-1 flex min-h-10 w-full items-center justify-between gap-2 text-left font-semibold text-blue-700 hover:underline dark:text-blue-300">
        {ownBooking && saved.acknowledgement === 'due' ? 'Review and acknowledge' : 'View saved record'} <ChevronRight aria-hidden="true" className="size-4" />
      </button>}
    </section>
  );
}
