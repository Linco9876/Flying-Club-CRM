import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Search, X, ArrowRight, Loader2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useFinancialProviders } from '../../context/financialProviderState';
import { getAuthorizedMenuItems } from '../../utils/rbac';
import { normalisePortalSearch, portalSearchItems, searchPortalItems, type PortalSearchItem } from '../../utils/portalSearch';
import { supabase } from '../../lib/supabase';

export function PortalSearch() {
  const { user } = useAuth();
  const { capabilities } = useFinancialProviders();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [live, setLive] = useState<PortalSearchItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [lookupError, setLookupError] = useState(false);
  const [selected, setSelected] = useState(0);
  const [recent, setRecent] = useState<string[]>([]);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const allowed = useMemo(() => new Set(getAuthorizedMenuItems(user).map(item => item.id)), [user]);
  const items = useMemo(() => portalSearchItems.filter(item => allowed.has(item.permission)
    && (!['billing', 'financial-dashboard', 'gift-vouchers'].includes(item.permission) || capabilities.financeEnabled)
    && (item.permission !== 'gift-vouchers' || capabilities.stripe.paymentsAvailable)), [allowed, capabilities.financeEnabled, capabilities.stripe.paymentsAvailable]);
  const results = useMemo(() => {
    if (query.trim()) return [...searchPortalItems(items, query), ...live];
    const recentItems = recent.flatMap(id => items.filter(item => item.id === id));
    return [...recentItems, ...items.filter(item => !recent.includes(item.id))].slice(0, 8);
  }, [query, items, live, recent]);
  const close = useCallback(() => {
    dialog.current?.close();
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        if (open) close();
        else setOpen(true);
      }
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [close, open]);
  useEffect(() => {
    setQuery(''); setLive([]); setRecent([]); setOpen(false);
    try {
      const value = JSON.parse(localStorage.getItem(`portal-search-pages:${user?.id}`) || '[]');
      if (Array.isArray(value)) {
        setRecent(value.flatMap(id => portalSearchItems.filter(page => page.id === id).map(page => page.id)).slice(0, 5));
      }
    } catch { /* Search is available without storage. */ }
  }, [user?.id]);
  useEffect(() => {
    if (!open) return;
    dialog.current?.showModal(); input.current?.focus();
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { dialog.current?.close(); document.body.style.overflow = previous; };
  }, [open]);
  useEffect(() => { setSelected(0); }, [query]);
  useEffect(() => {
    document.getElementById(`portal-search-result-${selected}`)?.scrollIntoView({ block: 'nearest' });
  }, [selected]);
  useEffect(() => {
    let cancelled = false;
    setLive([]); setLookupError(false); setBusy(false);
    const value = normalisePortalSearch(query).slice(0, 80);
    if (!open || !user || value.length < 2) return;
    const timer = window.setTimeout(async () => {
      setBusy(true);
      const pattern = `%${value.split(' ').join('%')}%`;
      // These are ordinary authenticated reads: server RLS remains authoritative.
      const jobs: Promise<PortalSearchItem[]>[] = [];
      if (allowed.has('students')) jobs.push((async () => {
        const { data, error } = await supabase.from('users').select('id,name').ilike('name', pattern).eq('is_active', true).order('name').limit(5);
        if (error) throw error;
        return (data || []).map(person => ({ id: `member:${person.id}`, title: person.name, description: 'Open member file', path: `/students/${person.id}`, permission: 'students', keywords: '', category: 'Members' }));
      })());
      if (allowed.has('aircraft')) jobs.push((async () => {
        const { data, error } = await supabase.from('aircraft').select('id,registration,make,model').or(`registration.ilike.${pattern},make.ilike.${pattern},model.ilike.${pattern}`).order('registration').limit(5);
        if (error) throw error;
        return (data || []).map(aircraft => ({ id: `aircraft:${aircraft.id}`, title: aircraft.registration, description: [aircraft.make, aircraft.model].filter(Boolean).join(' ') || 'Open aircraft details', path: `/aircraft/${aircraft.id}`, permission: 'aircraft', keywords: '', category: 'Aircraft' }));
      })());
      const responses = await Promise.allSettled(jobs);
      if (cancelled) return;
      setLive(responses.flatMap(result => result.status === 'fulfilled' ? result.value : []));
      setLookupError(responses.some(result => result.status === 'rejected'));
      setBusy(false);
    }, 300);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [query, open, user, allowed]);
  const choose = (item: PortalSearchItem) => {
    const shortcut = portalSearchItems.find(page => page.id === item.id);
    if (shortcut) {
      const next = [shortcut.id, ...recent.filter(id => id !== shortcut.id)].slice(0, 5);
      setRecent(next);
      try { localStorage.setItem(`portal-search-pages:${user?.id}`, JSON.stringify(next)); } catch { /* Optional page shortcuts only. */ }
    }
    close(); setQuery(''); navigate(item.path);
  };
  return <>
    <button ref={trigger} type="button" onClick={() => setOpen(true)} aria-label="Search portal" aria-haspopup="dialog"
      aria-expanded={open} aria-keyshortcuts="Control+K Meta+K" title="Search portal (Ctrl or ⌘ K)"
      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white">
      <Search className="h-5 w-5" aria-hidden="true" />
    </button>
    {open && createPortal(<dialog ref={dialog} onCancel={event => { event.preventDefault(); close(); }}
      onClick={event => { if (event.target === event.currentTarget) close(); }}
      aria-labelledby="portal-search-title" className="m-auto w-[calc(100%-2rem)] max-w-2xl overflow-hidden rounded-2xl bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/60 dark:bg-slate-900 dark:text-white">
      <div className="p-4">
        <div className="mb-3 flex items-center justify-between"><h2 id="portal-search-title" className="font-bold">Search portal</h2><button type="button" onClick={close} aria-label="Close search" className="rounded-lg p-2 hover:bg-slate-100 dark:hover:bg-slate-800"><X className="h-5 w-5" /></button></div>
        <input ref={input} value={query} onChange={event => setQuery(event.target.value)} placeholder="What would you like to do?"
          role="combobox" aria-label="Search pages, tasks, members and aircraft" aria-expanded="true" aria-controls="portal-search-results" aria-autocomplete="list"
          aria-activedescendant={results[selected] ? `portal-search-result-${selected}` : undefined}
          onKeyDown={event => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setSelected(current => Math.max(0, Math.min(results.length - 1, current + (event.key === 'ArrowDown' ? 1 : -1)))); }
            if (event.key === 'Enter' && results[selected]) { event.preventDefault(); choose(results[selected]); }
          }}
          className="min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-base outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-200 dark:border-slate-600 dark:bg-slate-950" />
        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">Try “book a flight”, “pay membership”{allowed.has('outstanding-records') ? ', “find my draft”' : ''}, or an aircraft registration{allowed.has('students') ? ' or member name' : ''}.</p>
      </div>
      <div className="max-h-[55dvh] overflow-y-auto border-t border-slate-200 p-2 dark:border-slate-700">
        {!query.trim() && <p className="px-3 py-2 text-xs font-semibold uppercase text-slate-500">{recent.length ? 'Recent pages & useful shortcuts' : 'Useful shortcuts'}</p>}
        <ul id="portal-search-results" role="listbox" aria-label="Search results">
          {results.map((item, index) => <li id={`portal-search-result-${index}`} key={item.id} role="option" aria-selected={selected === index}
            onMouseMove={() => setSelected(index)} onClick={() => choose(item)}
            className={`flex cursor-pointer items-center gap-3 rounded-xl p-3 ${selected === index ? 'bg-blue-50 text-blue-950 dark:bg-blue-950 dark:text-blue-100' : ''}`}>
            <div className="min-w-0 flex-1"><p className="text-xs text-slate-500 dark:text-slate-400">{item.category}</p><p className="font-semibold">{item.title}</p><p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{item.description}</p></div><ArrowRight className="h-4 w-4 shrink-0" />
          </li>)}
        </ul>
        {busy && <p role="status" className="flex items-center gap-2 p-3 text-sm"><Loader2 className="h-4 w-4 animate-spin" />Searching records…</p>}
        {!busy && results.length === 0 && <p role="status" className="p-3 text-sm">No matches. Try a shorter task, member name or aircraft registration. Only results available to your account are shown.</p>}
        {lookupError && <p role="status" className="p-3 text-sm text-amber-700 dark:text-amber-300">Record search is temporarily unavailable. Page and task shortcuts still work; try again shortly.</p>}
      </div>
      <p className="border-t border-slate-200 p-3 text-xs text-slate-500 dark:border-slate-700">↑ ↓ to browse · Enter to open · Esc to close. Search opens pages; it does not submit changes.</p>
    </dialog>, document.body)}
  </>;
}
