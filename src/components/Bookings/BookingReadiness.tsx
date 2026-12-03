import { useEffect, useState } from 'react';
import { AlertCircle, ArrowUpRight, CheckCircle2, Clock, Loader2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { getProfileReadinessDestination } from '../../utils/profileReadiness';

export interface FlightReadiness {
  state: 'ready' | 'approval' | 'blocked' | 'warning' | 'unknown';
  message: string;
  action?: 'membership' | 'medical' | 'licence' | 'endorsement' | 'instructor' | 'currency' | 'logbook';
}

interface ReadinessInput {
  enabled: boolean;
  pilotId?: string;
  aircraftId?: string;
  instructorId?: string;
  start?: string;
  end?: string;
}

export function useBookingReadiness({ enabled, pilotId, aircraftId, instructorId, start, end }: ReadinessInput) {
  const [resolved, setResolved] = useState<{ key: string; result: FlightReadiness }>();
  const [attempt, setAttempt] = useState(0);
  const key = enabled && pilotId && aircraftId && start && end
    ? [pilotId, aircraftId, instructorId, start, end, attempt].join('|')
    : '';
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const run = async () => {
      const started = performance.now();
      try {
        const { data, error } = await supabase.rpc('preview_flight_booking', {
          p_aircraft_id: aircraftId,
          p_pilot_id: pilotId,
          p_instructor_id: instructorId || null,
          p_start: start,
          p_end: end,
        }).abortSignal(controller.signal);
        if (error || !data?.state || typeof data.message !== 'string') throw error || new Error('Missing booking eligibility');
        if (!controller.signal.aborted) {
          setResolved({ key, result: data });
          performance.measure('bfc.booking.eligibility', { start: started, end: performance.now() });
        }
      } catch {
        if (!controller.signal.aborted) setResolved({ key, result: { state: 'unknown', message: 'The eligibility check couldn’t load. Try it again or continue in the booking form.' } });
      }
    };
    const timer = window.setTimeout(() => void run(), 350);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [aircraftId, end, instructorId, key, pilotId, start]);
  return {
    loading: Boolean(key && resolved?.key !== key),
    result: key && resolved?.key === key ? resolved.result : undefined,
    retry: () => setAttempt(value => value + 1),
  };
}

const ownLinks = {
  medical: { label: 'Open medicals', to: getProfileReadinessDestination('medical') },
  licence: { label: 'Open pilot licences', to: '/settings?tab=account-info&focus=licences' },
  endorsement: { label: 'Open endorsements', to: '/settings?tab=account-info&focus=endorsements' },
  membership: { label: 'Open membership', to: '/membership?tab=mine' },
  currency: { label: 'Open reviews', to: getProfileReadinessDestination('flight-review') },
  logbook: { label: 'Open logbook', to: '/pilot-file?tab=logbook' },
};

export function BookingReadiness({
  loading,
  result,
  retry,
  pilotId,
  ownBooking,
}: {
  loading: boolean;
  result?: FlightReadiness;
  retry: () => void;
  pilotId?: string;
  ownBooking: boolean;
}) {
  if (!loading && !result) return null;
  const action = result?.action;
  const link = action && action !== 'instructor'
    ? ownBooking ? ownLinks[action] : pilotId ? { label: 'Open pilot file', to: `/students/${pilotId}` } : null
    : null;
  const positive = result?.state === 'ready';
  const needsAttention = result?.state === 'blocked' || result?.state === 'warning';
  const heading = loading ? 'Checking aircraft eligibility'
    : result?.state === 'approval' ? 'Instructor approval required'
      : positive ? 'Aircraft eligibility checked'
        : needsAttention ? 'Needs attention' : 'Eligibility check unavailable';
  const Icon = loading ? Loader2 : positive ? CheckCircle2 : result?.state === 'approval' ? Clock : AlertCircle;
  return (
    <div role="status" className={`flex items-start gap-2.5 rounded-xl border p-3 text-sm ${needsAttention
      ? 'border-amber-200 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100'
      : 'border-slate-200 bg-slate-50 text-slate-900 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-100'}`}>
      <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${loading ? 'animate-spin' : positive ? 'text-emerald-700 dark:text-emerald-300' : ''}`} />
      <div className="min-w-0">
        <p className="font-semibold">{heading}</p>
        {result && <p className="mt-0.5 text-xs leading-relaxed">{result.message}</p>}
        {link && <Link to={link.to} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex min-h-9 items-center gap-1 font-semibold underline">{link.label} <ArrowUpRight className="size-3" aria-hidden="true" /></Link>}
        {result?.state === 'unknown' && <button type="button" onClick={retry} className="mt-1 min-h-9 font-semibold underline">Retry eligibility check</button>}
        {positive && <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">The portal checks availability and booking rules again when you save.</p>}
      </div>
    </div>
  );
}
