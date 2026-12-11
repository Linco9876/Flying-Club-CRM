import { formatPhoneNumber } from '../../utils/phoneNumbers';
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { History } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { supabase } from '../../lib/supabase';

import { usefulBookingHistory, historyFieldLabel, historyActionLabel, historyActionDetails, type BookingHistoryEntry as HistoryEntry } from '../../utils/bookingHistoryPresentation';

async function readAll(makeQuery: () => any) {
  const rows: any[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await makeQuery().range(offset, offset + 499);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < 500) return rows;
  }
}

export function BookingHistoryButton({ bookingId, flightLogId, iconOnly = false }: { bookingId?: string | null; flightLogId?: string | null; iconOnly?: boolean }) {
  const { user } = useAuth();
  const canViewHistory = (['admin', 'instructor'] as const).some(role => user?.role === role || user?.roles?.includes(role));
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!open || !canViewHistory) return;
    let active = true;
    setLoading(true); setError(''); setEntries([]);
    void (async () => {
      let linkedBookingId = bookingId;
      if (!linkedBookingId && flightLogId) {
        const result = await supabase.from('flight_logs').select('booking_id').eq('id', flightLogId).maybeSingle();
        if (result.error) throw result.error;
        linkedBookingId = result.data?.booking_id;
      }
      const logResult = flightLogId
        ? await supabase.from('flight_logs').select('id,created_at').eq('id', flightLogId)
        : { data: [], error: null };
      if (logResult.error) throw logResult.error;
      const logIds = flightLogId ? [flightLogId] : [];
      const bookingResult = linkedBookingId
        ? await supabase.from('bookings').select('id,created_at').eq('id', linkedBookingId).maybeSingle()
        : { data: null, error: null };
      if (bookingResult.error) throw bookingResult.error;
      const logFilters = [
        ...logIds.map(id => 'record_id.eq.' + id),
        ...(flightLogId && linkedBookingId ? ['old_data->>booking_id.eq.' + linkedBookingId, 'new_data->>booking_id.eq.' + linkedBookingId] : []),
      ];
      const operationFilters = [
        ...(linkedBookingId ? ['and(entity_type.eq.booking,entity_id.eq.' + linkedBookingId + ')'] : []),
        ...logIds.map(id => 'and(entity_type.eq.flight_log,entity_id.eq.' + id + ')'),
      ];
      const [bookingRows, logRows, operations] = await Promise.all([
        linkedBookingId ? readAll(() => supabase.from('admin_audit_log').select('*').eq('table_name', 'bookings').eq('record_id', linkedBookingId).order('occurred_at', { ascending: false }).order('id')) : [],
        logFilters.length ? readAll(() => supabase.from('admin_audit_log').select('*').eq('table_name', 'flight_logs').or(logFilters.join(',')).order('occurred_at', { ascending: false }).order('id')) : [],
        operationFilters.length ? readAll(() => supabase.from('operations_audit_events').select('*').or(operationFilters.join(',')).order('created_at', { ascending: false }).order('id')) : [],
      ]);
      const history: HistoryEntry[] = [...bookingRows, ...logRows].map(row => ({
        id: row.id, recordId: row.record_id, at: row.occurred_at, source: row.table_name === 'bookings' ? 'Booking' : 'Flight log',
        action: row.action, actor: row.actor_id, before: row.old_data, after: row.new_data, fields: row.changed_fields,
      }));
      history.push(...operations.map(row => ({
        id: row.id, recordId: row.entity_id, at: row.created_at, source: row.entity_type === 'booking' ? 'Booking' : 'Flight log',
        action: row.action, actor: row.actor_id, before: row.before_data, after: row.after_data, metadata: row.metadata,
      })));
      if (bookingResult.data?.created_at) history.push({ id: 'booking-created', recordId: linkedBookingId || undefined, at: bookingResult.data.created_at, source: 'Booking', action: 'Created (record timestamp)', before: null, after: null });
      for (const log of logResult.data || []) if (log.created_at) history.push({ id: 'log-created-' + log.id, recordId: log.id, at: log.created_at, source: 'Flight log', action: 'Created (record timestamp)', before: null, after: null });
      const visibleHistory = usefulBookingHistory(history);
      const references = new Set<string>();
      visibleHistory.forEach(entry => {
        if (entry.actor) references.add(entry.actor);
        for (const snapshot of [entry.before, entry.after, entry.metadata]) Object.entries(snapshot || {}).forEach(([key,value]) => {
          if (typeof value === 'string' && /(_id|_by|Id)$/.test(key)) references.add(value);
        });
      });
      const labels: Record<string, string> = {};
      if (references.size) {
        const ids = [...references].filter(id => /^[0-9a-f-]{36}$/i.test(id));
        for (let offset = 0; offset < ids.length; offset += 100) {
          const results = await Promise.all([
            supabase.from('users').select('id,name').in('id', ids.slice(offset, offset + 100)),
            supabase.from('aircraft').select('id,registration').in('id', ids.slice(offset, offset + 100)),
          ]);
          for (const result of results) {
            if (result.error) throw result.error;
            for (const row of result.data || []) labels[row.id] = 'name' in row ? String(row.name) : row.registration;
          }
        }
      }
      if (active) { setEntries(visibleHistory); setNames(labels); }
    })().catch(() => { if (active) setError('Booking history could not be loaded. Please retry.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [open, canViewHistory, bookingId, flightLogId, retry]);
  if (!canViewHistory || (!bookingId && !flightLogId)) return null;
  const valueLabel = (value: unknown, field?: string) => {
    if (value == null || value === '') return 'Not recorded';
    if (typeof value === 'boolean') return value ? 'Yes' : 'No';
    if (typeof value === 'string') {
      if (field === 'guest_phone') return formatPhoneNumber(value) || 'Not recorded';
      if (names[value]) return names[value];
      if (/^[0-9a-f-]{36}$/i.test(value)) return 'Record unavailable';
      if (/^\d{4}-\d{2}-\d{2}T/.test(value) && !Number.isNaN(Date.parse(value))) return new Date(value).toLocaleString('en-AU');
      return value;
    }
    if (typeof value === 'object' && value && 'method' in value && 'basis' in value && 'amount' in value) {
      const fee = value as { method: string; basis: string; amount: number; percentage?: number; baseAmount?: number; durationHours?: number; unitRate?: number; chargeType?: string };
      return `${fee.basis}: ${fee.method === 'percentage' ? `${fee.percentage}% of $${Number(fee.baseAmount || 0).toFixed(2)} = ` : ''}$${Number(fee.amount).toFixed(2)}${fee.method === 'percentage' && fee.chargeType !== 'flat' ? ` (${fee.durationHours} booked hours at $${Number(fee.unitRate).toFixed(2)}/hour)` : ''}`;
    }
    return JSON.stringify(value, null, 2);
  };
  return <>
    <button ref={trigger} type="button" onClick={() => setOpen(true)} aria-label="History" title="History" className={`rounded-md border border-gray-300 bg-white text-sm font-medium text-gray-700 hover:bg-gray-100 ${iconOnly ? 'inline-flex h-8 w-8 items-center justify-center' : 'px-3 py-1.5'}`}>
      {iconOnly ? <History className="h-4 w-4" aria-hidden="true" /> : 'History'}
    </button>
    {open && createPortal(<div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/50 p-4" onClick={event => event.stopPropagation()} onKeyDown={event => { event.stopPropagation(); if (event.key === 'Escape') { event.preventDefault(); close(); } }}>
      <section role="dialog" aria-modal="true" aria-label={flightLogId ? 'Booking and flight log history' : 'Booking history'} className="max-h-[calc(var(--portal-viewport-height)*0.9)] w-full max-w-3xl overflow-y-auto rounded-xl bg-white p-5 text-gray-900 shadow-xl">
        <div className="flex items-center justify-between gap-3"><h2 className="text-lg font-semibold">{flightLogId ? 'Booking and flight log history' : 'Booking history'}</h2><button autoFocus type="button" onClick={close} className="rounded border px-3 py-1.5">Close history</button></div>
        <p className="mt-2 text-sm text-gray-500">Booking and log changes are shown below. Routine system updates are hidden. Dates use your local timezone.</p>
        {loading && <p className="mt-4">Loading history…</p>}
        {error && <p role="alert" className="mt-4 text-red-700">{error} <button type="button" className="underline" onClick={() => setRetry(n => n + 1)}>Retry</button></p>}
        {!loading && !error && !entries.length && <p className="mt-4">No recorded history is available.</p>}
        {entries.map(entry => {
          const fields = entry.fields || [];
          return <details key={entry.id} className="mt-3 rounded-lg border p-3">
            <summary className="cursor-pointer text-sm"><strong>{entry.source} {historyActionLabel(entry).replace(/^./, letter => letter.toLowerCase())}</strong><br />{new Date(entry.at).toLocaleString('en-AU')} · {entry.actor ? names[entry.actor] || 'Staff member (name unavailable)' : entry.action.startsWith('Created') ? 'Creator not recorded in this event' : 'System / actor not recorded'}{historyActionDetails(entry).map((detail, index) => <span key={index} className="mt-1 block whitespace-pre-wrap break-words text-gray-700">{detail}</span>)}<span className="mt-2 block text-xs text-gray-500">Expand for change details</span></summary>
            <dl className="mt-3 space-y-3 text-sm">{fields.map(field => <div key={field}><dt className="font-semibold">{historyFieldLabel(field)}</dt><dd className="whitespace-pre-wrap break-words">Before: {valueLabel(entry.before?.[field], field)}<br />After: {valueLabel(entry.after?.[field], field)}</dd></div>)}</dl>
            {entry.metadata && Object.keys(entry.metadata).length > 0 && <dl className="mt-3 space-y-2 text-sm">{Object.entries(entry.metadata).map(([key, value]) => <div key={key}><dt className="font-semibold">{historyFieldLabel(key)}</dt><dd>{valueLabel(value)}</dd></div>)}</dl>}
            <details className="mt-3 text-xs"><summary className="cursor-pointer font-medium">Full audit snapshots</summary><pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded bg-gray-50 p-3">{JSON.stringify({ before: entry.before, after: entry.after }, null, 2)}</pre></details>
          </details>;
        })}
      </section>
    </div>, trigger.current?.closest('dialog[open]') || document.body)}
  </>;
}

