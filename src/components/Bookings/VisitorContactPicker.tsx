import { formatPhoneNumber } from '../../utils/phoneNumbers';
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Contact, Loader2, Search, X } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { mapPastVisitorRow, type PastVisitor } from '../../utils/casualContacts';

export const VisitorContactPicker = ({ onSelect, onClose }: {
  onSelect: (visitor: PastVisitor) => void;
  onClose: () => void;
}) => {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [rows, setRows] = useState<PastVisitor[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const pageSize = 50;

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    const timer = window.setTimeout(async () => {
      try {
        const result = await supabase.rpc('list_past_visitors', {
          p_query: query.trim(), p_limit: pageSize, p_offset: page * pageSize,
        });
        if (result.error) throw result.error;
        if (!cancelled) setRows((result.data || []).map(mapPastVisitorRow));
      } catch {
        if (!cancelled) setError('The visitor list could not be loaded. Please try again.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 200);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [query, page, retry]);

  return createPortal(
    <dialog ref={dialog} aria-labelledby="visitor-contact-title"
      onCancel={event => { event.preventDefault(); onClose(); }}
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}
      className="m-auto w-[calc(100%-2rem)] max-w-xl rounded-xl p-0 shadow-xl backdrop:bg-black/50">
      <div className="flex max-h-[calc(var(--portal-viewport-height)*0.85)] flex-col bg-white text-slate-900">
        <header className="flex items-center justify-between border-b p-4">
          <h2 id="visitor-contact-title" className="flex items-center gap-2 text-lg font-semibold"><Contact className="h-5 w-5" /> Visitor contacts</h2>
          <button type="button" onClick={onClose} aria-label="Close visitor contacts" className="rounded p-2 hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </header>
        <div className="p-4">
          <label className="relative block"><span className="sr-only">Search visitors by name, email or phone</span>
            <Search className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
            <input autoFocus type="search" value={query} onChange={event => { setLoading(true); setQuery(event.target.value); setPage(0); }} placeholder="Search name, email or phone" className="w-full rounded-lg border py-2 pl-9 pr-3 text-sm" />
          </label>
          <p className="mt-2 text-xs text-slate-500">Select a visitor to use their saved contact details. Existing portal users are booked under their profile.</p>
        </div>
        <div className="min-h-32 overflow-y-auto border-t" aria-busy={loading}>
          {loading ? <p role="status" className="flex items-center justify-center gap-2 p-8"><Loader2 className="h-4 w-4 animate-spin" /> Loading visitors…</p>
            : error ? <div role="alert" className="p-4 text-sm">{error} <button type="button" onClick={() => setRetry(value => value + 1)} className="text-blue-700 underline">Retry</button></div>
            : rows.length === 0 ? <p className="p-8 text-center text-sm text-slate-500">No visitors found.</p>
            : rows.map(visitor => {
              const archived = Boolean(visitor.promotedToUserId && visitor.portalProfileIsActive === false);
              return <button key={visitor.id} type="button" disabled={archived} onClick={() => onSelect(visitor)} className="block w-full border-b px-4 py-3 text-left hover:bg-blue-50 focus:bg-blue-50 disabled:opacity-50">
                <span className="block font-semibold">{visitor.name}</span>
                <span className="block break-words text-sm text-slate-600">{[visitor.email, formatPhoneNumber(visitor.phone)].filter(Boolean).join(' · ') || 'No email or phone saved'}</span>
                {visitor.promotedToUserId && <span className="text-xs text-slate-500">{archived ? 'Archived profile — restore in Members first' : 'Portal user'}</span>}
              </button>;
            })}
        </div>
        <footer className="flex items-center justify-between gap-3 p-3 text-sm">
          <button type="button" disabled={loading || page === 0} onClick={() => { setLoading(true); setPage(value => value - 1); }} className="rounded border px-3 py-2 disabled:opacity-40">Previous</button>
          <span>Page {page + 1}</span>
          <button type="button" disabled={loading || Boolean(error) || rows.length < pageSize} onClick={() => { setLoading(true); setPage(value => value + 1); }} className="rounded border px-3 py-2 disabled:opacity-40">Next</button>
        </footer>
      </div>
    </dialog>, document.body,
  );
};
