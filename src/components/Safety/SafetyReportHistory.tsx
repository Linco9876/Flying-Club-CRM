import React, { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';

interface Entry {
  id: string; action: string; changed_at: string; changed_by_name: string;
  old_values: Record<string, unknown> | null; new_values: Record<string, unknown> | null;
}

export function SafetyReportHistory({ reportId, aircraft }: {
  reportId: string; aircraft: { id: string; registration: string }[];
}) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true); setError(''); setEntries([]);
    void supabase.from('safety_report_history').select('*').eq('report_id', reportId)
      .order('changed_at', { ascending: false }).then(({ data, error }) => {
        if (!active) return;
        if (error) setError('Audit history could not be loaded.');
        else setEntries((data || []) as Entry[]);
        setLoading(false);
      });
    return () => { active = false; };
  }, [reportId, attempt]);
  const display = (key: string, value: unknown) => {
    if (value == null || value === '') return 'Not recorded';
    if (typeof value === 'boolean') return value ? 'Yes' : 'No';
    if (key === 'aircraft_id') return aircraft.find(item => item.id === value)?.registration || String(value);
    return Array.isArray(value) ? value.join(', ') || 'None' : String(value);
  };
  return <details className="rounded-lg border p-3">
    <summary className="cursor-pointer font-semibold">Audit history (staff only)</summary>
    <p className="mt-2 text-xs text-gray-500">Read-only history. Existing reports have a starting snapshot from when audit tracking was enabled; earlier edits cannot be reconstructed.</p>
    {loading && <p className="mt-2 text-sm">Loading history…</p>}
    {error && <p role="alert">{error} <button type="button" className="underline" onClick={() => setAttempt(value => value + 1)}>Retry</button></p>}
    {entries.map(entry => {
      const after = entry.new_values || entry.old_values || {};
      const fields = Object.keys(after).filter(key => !['id', 'revision', 'updated_at'].includes(key)
        && (entry.action !== 'updated' || JSON.stringify(entry.old_values?.[key]) !== JSON.stringify(after[key])));
      return <section key={entry.id} className="mt-3 border-t pt-3 text-sm">
        <p className="font-semibold">{entry.action === 'baseline' ? 'Starting snapshot' : entry.action} · {entry.changed_by_name}</p>
        <p className="text-xs text-gray-500">{new Date(entry.changed_at).toLocaleString('en-AU')}</p>
        <dl className="mt-2 space-y-2">{fields.map(key => <div key={key}>
          <dt className="font-medium capitalize">{key.replace(/_/g, ' ')}</dt>
          <dd className="whitespace-pre-wrap break-words">{entry.action === 'updated'
            ? <>Before: {display(key, entry.old_values?.[key])}<br />After: {display(key, after[key])}</>
            : display(key, after[key])}</dd>
        </div>)}</dl>
      </section>;
    })}
  </details>;
}
