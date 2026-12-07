import { useEffect, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { AircraftLevy, clubDate, levyStatus, validateLevy, isLevyExemptType } from '../../utils/aircraftLevies';

type Draft = Omit<AircraftLevy, 'id' | 'aircraft_id'>;
const input = 'mt-1 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-600 dark:bg-slate-900 dark:text-white';
export function AircraftLeviesPanel({ aircraftId, canEdit, flightTypes, onChanged, compact = false, levies }: {
 aircraftId: string; canEdit: boolean; flightTypes: {id:string;name:string;active:boolean}[]; onChanged?:()=>void; compact?: boolean; levies?: AircraftLevy[];
}) {
 const [rows,setRows]=useState<AircraftLevy[]>([]), [loading,setLoading]=useState(true), [error,setError]=useState('');
 const [draft,setDraft]=useState<Draft|null>(null), [saving,setSaving]=useState(false), [revision,setRevision]=useState(0), [history,setHistory]=useState(false);
 useEffect(()=>{if(levies)return;let cancelled=false;setLoading(true);setError('');setRows([]);setDraft(null);
 void (async()=>{const {data,error}=await supabase.from('aircraft_levies').select('*').eq('aircraft_id',aircraftId).order('starts_on',{ascending:false});if(cancelled)return;if(error)setError('Could not load levies. Try again before relying on these prices.');else setRows(data||[]);setLoading(false)})();return()=>{cancelled=true};},[aircraftId,revision,levies]);
 const refresh=()=>{setRevision(r=>r+1);onChanged?.()};
 const save=async()=>{if(!draft||saving)return;const issue=validateLevy(draft);if(issue){setError(issue);return}setSaving(true);setError('');
 const {error}=await supabase.from('aircraft_levies').insert({...draft,aircraft_id:aircraftId,name:draft.name.trim(),reason:draft.reason.trim()});
 setSaving(false);if(error){setError('Could not save the levy. Check your administrator session and try again.');return}setDraft(null);refresh();};
 const end=async(row:AircraftLevy)=>{if(!window.confirm(`End ${row.name}? It will no longer apply to newly logged flights. Previously logged charges and audit history are retained.`))return;setSaving(true);const {error}=await supabase.from('aircraft_levies').update({enabled:false}).eq('id',row.id).eq('aircraft_id',aircraftId);setSaving(false);if(error)setError('Could not end the levy. Please try again.');else refresh();};
 const isLoading = !levies && loading;
 const visible=(levies ?? rows).filter(r=>history||['Active','Scheduled'].includes(levyStatus(r)));
 if (compact && !isLoading && !error && !visible.length) return null;
 return <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 dark:border-slate-700 dark:bg-slate-900" aria-label="Temporary aircraft levies">
 <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-lg font-semibold text-slate-900 dark:text-white">Temporary levies</h2><p className="mt-1 max-w-2xl text-sm text-slate-600 dark:text-slate-300">{compact ? 'Active hourly levies are included in the per-hour rates above. Per-flight levies are charged separately.' : 'Added to the selected payment types for flights within these dates (Bendigo time). Amounts include GST. Trial flights, free flights and voucher redemptions are excluded.'}</p></div>
 {canEdit&&!draft&&<button type="button" onClick={()=>setDraft({name:'Fuel levy',reason:'',amount:0,basis:'hour',starts_on:clubDate(),ends_on:'',enabled:true,flight_type_ids:flightTypes.filter(t=>t.active&&/^(pre.?paid|payg)$/i.test(t.name)).map(t=>t.id)})} className="flex min-h-11 items-center gap-2 rounded-lg bg-blue-600 px-3 text-sm font-semibold text-white"><Plus size={16}/> Add levy</button>}</div>
 {error&&<p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">{error} {!draft&&<button onClick={refresh} className="ml-2 underline">Retry</button>}</p>}
 {draft&&<form onSubmit={e=>{e.preventDefault();void save()}} className="mt-4 space-y-4 rounded-xl bg-slate-50 p-4 dark:bg-slate-800">
 <div className="flex justify-between"><h3 className="font-semibold">New temporary levy</h3><button type="button" disabled={saving} aria-label="Close levy form" onClick={()=>setDraft(null)} className="min-h-11 min-w-11"><X size={20}/></button></div>
 <div className="grid gap-4 sm:grid-cols-2"><label className="text-sm">Name<input required maxLength={80} className={input} value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})}/></label>
 <label className="text-sm">Charge basis<select className={input} value={draft.basis} onChange={e=>setDraft({...draft,basis:e.target.value as Draft['basis']})}><option value="hour">Per engine hour</option><option value="flight">Per flight</option></select></label>
 <label className="text-sm">Amount ($, including GST)<input required type="number" min="0.01" max="99999.99" step="0.01" className={input} value={draft.amount||''} onChange={e=>setDraft({...draft,amount:e.target.value===''?0:Number(e.target.value)})}/></label>
 <label className="text-sm">Starts on<input required type="date" className={input} value={draft.starts_on} onChange={e=>setDraft({...draft,starts_on:e.target.value})}/></label>
 <label className="text-sm">Ends on (inclusive)<input required type="date" min={draft.starts_on} className={input} value={draft.ends_on} onChange={e=>setDraft({...draft,ends_on:e.target.value})}/></label></div>
 <label className="block text-sm">Reason shown to members<textarea required maxLength={500} className={input} value={draft.reason} onChange={e=>setDraft({...draft,reason:e.target.value})}/></label>
 <fieldset><legend className="text-sm font-semibold">Apply to payment types</legend><div className="mt-2 grid gap-2 sm:grid-cols-2">{flightTypes.filter(t=>t.active&&!isLevyExemptType(t.name)).map(t=><label key={t.id} className="flex min-h-11 items-center gap-3 rounded-lg border border-slate-200 p-2 text-sm dark:border-slate-600"><input type="checkbox" checked={draft.flight_type_ids.includes(t.id)} onChange={e=>setDraft({...draft,flight_type_ids:e.target.checked?[...draft.flight_type_ids,t.id]:draft.flight_type_ids.filter(id=>id!==t.id)})}/>{t.name}</label>)}</div></fieldset>
 <p className="text-sm text-slate-600 dark:text-slate-300">This adds to existing rates; it does not replace other surcharges. Existing logged flights and invoices are not changed. To change a levy, end it and add a replacement.</p>
 <button disabled={saving} className="min-h-11 rounded-lg bg-blue-600 px-4 font-semibold text-white disabled:opacity-50">{saving?'Saving…':'Save levy'}</button></form>}
 {isLoading?<p className="mt-4 text-sm" role="status">Loading levies…</p>:<div className="mt-4 space-y-3">{!visible.length&&!error&&<p className="text-sm text-slate-500">No active or scheduled levies.</p>}{visible.map(row=><article key={row.id} className="rounded-lg border border-slate-200 p-3 dark:border-slate-700"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">{row.name} <span className="ml-1 text-xs font-normal text-slate-500">{levyStatus(row)}</span></h3><strong>${Number(row.amount).toFixed(2)} / {row.basis==='hour'?'engine hour':'flight'}</strong></div><p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{row.reason}</p><p className="mt-2 text-xs text-slate-500">{row.ends_on === '9999-12-31' ? `From ${row.starts_on} until ended` : `${row.starts_on} to ${row.ends_on}`} · {flightTypes.filter(t=>row.flight_type_ids.includes(t.id)).map(t=>t.name).join(', ')}</p>{canEdit&&row.enabled&&levyStatus(row)!=='Expired'&&<button disabled={saving} onClick={()=>void end(row)} className="mt-2 min-h-11 text-sm font-semibold text-red-700 dark:text-red-300">End levy</button>}</article>)}</div>}
 {canEdit&&<button onClick={()=>setHistory(!history)} className="mt-3 min-h-11 text-sm font-semibold text-blue-700 dark:text-blue-300">{history?'Hide ended levies':'Show ended levies'}</button>}
 </section>;
}
