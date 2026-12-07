import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { calculateHoursRemaining, maintenanceMeterLabel, parseLocalDate } from '../../utils/maintenanceRules';
import { loadRecordPages } from '../../utils/trainingRecordQueries';

interface Check {
  id: string;
  title: string;
  status: string;
  due_meter: 'tach' | 'airswitch';
  current_meter_hours: number | null;
  next_due_hours: number | null;
  next_due_date: string | null;
  scheduling_pending: boolean;
}

interface OpenDefect {
  id: string;
  summary: string | null;
  description: string | null;
  status: string;
  severity: string | null;
  grounded_aircraft: boolean;
}

const checkOrder: Record<string, number> = { overdue: 0, due: 1, upcoming: 2 };
const cardClass = 'divide-y divide-slate-200 rounded-xl border border-slate-200 dark:divide-slate-700 dark:border-slate-700';

export function AircraftCalendarMaintenance({ aircraftId }: { aircraftId: string }) {
  const [result, setResult] = useState<{ status: string; checks: Check[]; defects: OpenDefect[] } | null>(null);
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    setError(false);
    setResult(null);

    void Promise.all([
      supabase.from('aircraft').select('status').eq('id', aircraftId).single(),
      loadRecordPages<Check>((from, to) => supabase.from('maintenance_milestone_schedule')
        .select('id,title,status,due_meter,current_meter_hours,next_due_hours,next_due_date,scheduling_pending')
        .eq('aircraft_id', aircraftId).neq('status', 'completed').order('title').order('id').range(from, to)),
      loadRecordPages<OpenDefect>((from, to) => supabase.from('defects')
        .select('id,summary,description,status,severity,grounded_aircraft')
        .eq('aircraft_id', aircraftId).in('status', ['open', 'mel']).order('date_reported', { ascending: false }).order('id').range(from, to)),
    ]).then(([aircraft, checks, defects]) => {
      if (aircraft.error) throw aircraft.error;
      if (!active) return;
      checks.sort((a, b) => (checkOrder[a.status] ?? 3) - (checkOrder[b.status] ?? 3));
      setResult({ status: aircraft.data.status, checks, defects });
    }).catch(() => {
      if (active) setError(true);
    });

    return () => { active = false; };
  }, [aircraftId, revision]);

  if (error) return (
    <div role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">
      Maintenance could not be loaded. <button type="button" className="font-semibold underline" onClick={() => setRevision(value => value + 1)}>Try again</button>
    </div>
  );

  if (!result) return <p role="status" className="flex items-center gap-2 py-6 text-sm"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Loading maintenance…</p>;

  const unavailable = result.status !== 'serviceable';
  return <div className="space-y-5">
    <div className={`rounded-xl px-4 py-3 text-sm font-semibold capitalize ${unavailable ? 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200' : 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200'}`}>
      {result.status.replaceAll('_', ' ')}
    </div>
    <section>
      <h3 className="mb-2 text-sm font-semibold">Maintenance checks</h3>
      {result.checks.length ? (
        <ul className={cardClass}>
          {result.checks.map(check => {
            const remaining = calculateHoursRemaining(
              check.next_due_hours == null ? undefined : Number(check.next_due_hours),
              check.current_meter_hours == null ? undefined : Number(check.current_meter_hours),
            );
            const needsReading = check.due_meter === 'airswitch' && check.next_due_hours != null && remaining === null;
            const warning = check.status === 'due' || check.status === 'overdue';
            return <li key={check.id} className="px-4 py-3">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <p className="min-w-0 break-words text-sm font-semibold">{check.title}</p>
                {warning && <p className={`text-xs font-semibold capitalize ${check.status === 'overdue' ? 'text-red-700 dark:text-red-300' : 'text-amber-700 dark:text-amber-300'}`}>{check.status}</p>}
              </div>
              <div className="mt-1 space-y-1 text-sm text-slate-600 dark:text-slate-300">
                {check.scheduling_pending && <p>Deadline to be set</p>}
                {check.next_due_hours != null && (
                  <p>Due at {Number(check.next_due_hours).toLocaleString('en-AU', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} {maintenanceMeterLabel(check.due_meter)} hours
                    {remaining !== null && (remaining < 0 ? ` · ${Math.abs(remaining).toFixed(1)} h overdue` : ` · ${remaining.toFixed(1)} h remaining`)}
                  </p>
                )}
                {needsReading && <p className="font-medium text-amber-800 dark:text-amber-300">Awaiting Airswitch reading</p>}
                {check.next_due_date && <p>Due {parseLocalDate(check.next_due_date).toLocaleDateString('en-AU', { dateStyle: 'medium' })}</p>}
              </div>
            </li>;
          })}
        </ul>
      ) : <p className="text-sm text-slate-600 dark:text-slate-300">No upcoming maintenance checks are recorded.</p>}
    </section>
    <section>
      <h3 className="mb-2 text-sm font-semibold">Open defects and MEL</h3>
      {result.defects.length ? (
        <ul className={cardClass}>
          {result.defects.map(defect => <li key={defect.id} className="px-4 py-3">
            <p className="break-words text-sm font-semibold">{defect.summary || defect.description || 'Aircraft defect'}</p>
            {defect.summary && defect.description && defect.description !== defect.summary && <p className="mt-1 break-words text-sm text-slate-600 dark:text-slate-300">{defect.description}</p>}
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
              {[defect.status === 'mel' ? 'MEL' : 'Open', defect.severity, defect.grounded_aircraft ? 'Grounding reported' : null].filter(Boolean).join(' · ')}
            </p>
          </li>)}
        </ul>
      ) : <p className="text-sm text-slate-600 dark:text-slate-300">No open defects or MEL items.</p>}
    </section>
  </div>;
}
