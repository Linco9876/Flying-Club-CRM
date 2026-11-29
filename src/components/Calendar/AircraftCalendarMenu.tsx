import { AircraftLeviesPanel } from '../Aircraft/AircraftLeviesPanel';
import { useBillingSettings } from '../../hooks/useBillingSettings';
import React, { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ChevronDown, DollarSign, FileText, Loader2, Plane, Wrench, X, ExternalLink, BookOpen } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { can, getUserRoles, hasRole } from '../../utils/rbac';
import { isPrivateAircraft } from '../../utils/privateAircraft';
import { supabase } from '../../lib/supabase';
import { loadRecordPages } from '../../utils/trainingRecordQueries';

type Section = 'menu' | 'pricing' | 'documents';
type Price = { id: string; name: string; charge_type: string; solo_rate: number; dual_rate: number; flat_surcharge: number; weekend_surcharge: number };
type Document = { id: string; filename: string; document_type: string; file_path: string; url?: string };
const money = (value: number) => new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' }).format(Number(value));
const itemClass = 'flex min-h-14 w-full items-center gap-3 rounded-xl border border-slate-200 p-4 text-left text-sm font-semibold transition hover:border-blue-300 hover:bg-blue-50 focus-visible:outline-blue-600 dark:border-slate-700 dark:hover:bg-slate-800';

/** Mounted only for named aircraft in the signed-in calendar, never the kiosk. */
export const AircraftCalendarMenu = ({ aircraftId, registration }: { aircraftId: string; registration: string }) => {
  const { user } = useAuth();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [section, setSection] = useState<Section>('menu');
  const [open, setOpen] = useState(false);
  const {flightTypes} = useBillingSettings({enabled: open && section === 'pricing'});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [prices, setPrices] = useState<Price[]>([]);
  const [documents, setDocuments] = useState<Document[]>([]);
  const [revision, setRevision] = useState(0);
  const permitted = can(user, 'view-aircraft') && !isPrivateAircraft(aircraftId);
  const canSeeOperations = can(user, 'view-maintenance');
  const rolesKey = getUserRoles(user).join(',');
  const admin = hasRole(user, 'admin');

  useEffect(() => {
    if (!open || section === 'menu' || !permitted) return;
    let cancelled = false;
    setLoading(true); setError(''); setPrices([]); setDocuments([]);
    const load = async () => {
      if (section === 'pricing') {
        const [rates, types] = await Promise.all([
          loadRecordPages((from, to) => supabase.from('aircraft_rates').select('id,flight_type_id,charge_type,solo_rate,dual_rate,flat_surcharge,weekend_surcharge').eq('aircraft_id', aircraftId).order('id').range(from, to)),
          loadRecordPages((from, to) => supabase.from('flight_types').select('id,name,allowed_roles').eq('active', true).order('display_order').order('id').range(from, to)),
        ]);
        const visible = types.filter(t => admin || !t.allowed_roles?.length || t.allowed_roles.some((role: string) => rolesKey.split(',').includes(role)));
        const result = visible.flatMap(t => rates.filter(r => r.flight_type_id === t.id && r.charge_type !== 'not_used').map(r => ({ ...r, name: t.name })));
        if (!cancelled) setPrices(result);
      } else {
        const rows = await loadRecordPages((from, to) => supabase.from('aircraft_documents').select('id,filename,document_type,file_path').eq('aircraft_id', aircraftId).order('document_type').order('filename').order('id').range(from, to));
        if (!rows.length) { if (!cancelled) setDocuments([]); return; }
        const { data, error: signingError } = await supabase.storage.from('aircraft-documents').createSignedUrls(rows.map(r => r.file_path), 3600);
        if (signingError) throw signingError;
        const urls = new Map((data || []).map(r => [r.path, r.signedUrl]));
        if (!cancelled) setDocuments(rows.map(r => ({ ...r, url: urls.get(r.file_path) || undefined })));
      }
    };
    void load().catch(() => { if (!cancelled) setError(`Unable to load ${section}. Please try again.`); }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [open, section, aircraftId, permitted, rolesKey, admin, revision]);

  useEffect(() => {
    if (!permitted && dialog.current?.open) dialog.current.close();
  }, [permitted]);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, [open]);

  if (!permitted) return <span className="calendar-resource-title min-w-0 whitespace-normal break-words text-xs font-semibold text-gray-900">{registration}</span>;
  const close = () => dialog.current?.close();
  return <>
    <button type="button" aria-label={`${registration} aircraft options`} aria-haspopup="dialog" onClick={event => { event.stopPropagation(); setSection('menu'); setOpen(true); dialog.current?.showModal(); }} className="calendar-resource-title inline-flex min-h-8 min-w-0 items-center justify-center gap-1 rounded-md px-1 text-xs font-semibold text-black hover:bg-gray-100 focus-visible:outline-blue-600 dark:text-white dark:hover:bg-slate-700">
      <span className="whitespace-normal break-words">{registration}</span><ChevronDown className="h-3 w-3 shrink-0" />
    </button>
    <dialog ref={dialog} style={{ margin: 'auto' }} aria-labelledby={titleId} onClose={() => setOpen(false)} onClick={event => { event.stopPropagation(); if (event.target === event.currentTarget) close(); }} className="m-auto max-h-[85dvh] w-[calc(100%_-_2rem)] max-w-xl overflow-y-auto rounded-2xl bg-white p-0 text-left text-slate-900 shadow-2xl backdrop:bg-slate-950/50 dark:bg-slate-900 dark:text-slate-100">
      <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
        {section === 'menu' ? <div className="rounded-xl bg-blue-50 p-2 text-blue-700"><Plane className="h-5 w-5" /></div> : <button type="button" aria-label="Back to aircraft options" onClick={() => setSection('menu')} className="rounded-lg p-2 hover:bg-slate-100 dark:hover:bg-slate-800"><ArrowLeft className="h-5 w-5" /></button>}
        <div className="min-w-0 flex-1"><p className="text-xs font-medium text-slate-500">{registration}</p><h2 id={titleId} className="text-lg font-bold">{section === 'menu' ? 'Aircraft options' : section === 'pricing' ? 'Aircraft pricing' : 'Aircraft documents'}</h2></div>
        <button type="button" aria-label="Close aircraft options" onClick={close} className="rounded-lg p-2 hover:bg-slate-100 dark:hover:bg-slate-800"><X className="h-5 w-5" /></button>
      </header>
      <div className="space-y-3 p-4 sm:p-5">
        {section === 'menu' ? <>
          <button type="button" className={itemClass} onClick={() => setSection('pricing')}><DollarSign className="h-5 w-5 text-blue-600" /><span>Pricing<span className="block text-xs font-normal text-slate-500">Rates, charging basis and surcharges</span></span></button>
          <button type="button" className={itemClass} onClick={() => setSection('documents')}><FileText className="h-5 w-5 text-blue-600" /><span>Documents<span className="block text-xs font-normal text-slate-500">Documents from the aircraft profile</span></span></button>
          {canSeeOperations && <><Link onClick={close} className={itemClass} to={`/aircraft/${aircraftId}/logs`}><BookOpen className="h-5 w-5 text-blue-600" />Flight logs</Link><Link onClick={close} className={itemClass} to={`/aircraft/${aircraftId}?tab=milestones`}><Wrench className="h-5 w-5 text-blue-600" />Maintenance</Link></>}
        </> : loading ? <p role="status" className="flex items-center gap-2 py-8 text-sm text-slate-500"><Loader2 className="h-5 w-5 animate-spin" />Loading {section}…</p> : error ? <div role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-800">{error}<button type="button" className="ml-2 font-bold underline" onClick={() => setRevision(r => r + 1)}>Try again</button></div> : section === 'pricing' ? <>
          <p className="text-sm text-slate-500">All prices are in AUD and include GST. Temporary levies below are additional to the listed base rates.</p>
          <AircraftLeviesPanel aircraftId={aircraftId} canEdit={false} flightTypes={flightTypes}/>
          {!prices.length && <p className="rounded-xl bg-slate-50 p-5 text-sm text-slate-600 dark:bg-slate-800 dark:text-slate-300">No applicable pricing is published for this aircraft. Please contact the club for a quote.</p>}
          {prices.map(rate => <section key={rate.id} className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700">
            <div className="bg-slate-50 px-4 py-3 dark:bg-slate-800"><h3 className="font-semibold">{rate.name}</h3><p className="text-xs text-slate-500">{rate.charge_type === 'tach' ? 'Per tach hour' : rate.charge_type === 'per_pax' ? 'Per passenger' : rate.charge_type === 'free' ? 'No charge' : 'Flat rate'}</p></div>
            {rate.charge_type !== 'free' && <dl className="grid grid-cols-2 gap-3 p-4"><div><dt className="text-xs text-slate-500">Solo</dt><dd className="mt-1 text-xl font-bold tabular-nums">{money(rate.solo_rate)}</dd></div><div><dt className="text-xs text-slate-500">Dual</dt><dd className="mt-1 text-xl font-bold tabular-nums">{money(rate.dual_rate)}</dd></div></dl>}
            {rate.charge_type !== 'free' && (Number(rate.flat_surcharge) > 0 || Number(rate.weekend_surcharge) > 0) && <div className="space-y-1 border-t border-slate-200 px-4 py-3 text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300">{Number(rate.flat_surcharge) > 0 && <p>Flat surcharge: {money(rate.flat_surcharge)}</p>}{Number(rate.weekend_surcharge) > 0 && <p>Weekend surcharge: {money(rate.weekend_surcharge)}</p>}</div>}
          </section>)}
        </> : <>
          <p className="text-sm text-slate-500">Open a document in a new tab.</p>
          {!documents.length && <p className="rounded-xl bg-slate-50 p-5 text-sm text-slate-600 dark:bg-slate-800 dark:text-slate-300">No documents have been added to this aircraft yet.</p>}
          {documents.map(doc => <div key={doc.id} className="rounded-xl border border-slate-200 p-3 dark:border-slate-700"><p className="mb-1 text-xs font-medium text-slate-500">{doc.document_type || 'Other'}</p>{doc.url ? <a href={doc.url} target="_blank" rel="noopener noreferrer" className="flex min-h-10 items-center justify-between gap-3 break-words text-sm font-semibold text-blue-700 dark:text-blue-300"><span className="min-w-0 break-words">{doc.filename}</span><ExternalLink className="h-4 w-4 shrink-0" /></a> : <p className="text-sm">{doc.filename} — unavailable. Please contact the club.</p>}</div>)}
          {!!documents.length && <button type="button" onClick={() => setRevision(r => r + 1)} className="text-sm font-semibold text-blue-700 dark:text-blue-300">Refresh document links</button>}
        </>}
      </div>
    </dialog>
  </>;
};
