import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { PortalSectionLoader } from '../Layout/PortalSectionLoader';
import { supabase } from '../../lib/supabase';
import toast from 'react-hot-toast';
import { getSupabaseFunctionErrorMessage } from '../../lib/supabaseFunctionErrors';

export function PaymentReconciliation() {
 const [cases,setCases]=useState<any[]>([]);
 const [transactions,setTransactions]=useState<any[]>([]);
 const [history,setHistory]=useState<any[]|null>(null);
 const [loading,setLoading]=useState(false);
 const [error,setError]=useState('');
 const [showResolved,setShowResolved]=useState(false);
 const [selected,setSelected]=useState<any>(null);
 const [note,setNote]=useState('');
 const [reference,setReference]=useState('');
 const [busy,setBusy]=useState(false);
 const [recovery,setRecovery]=useState<any>(null);
 const [creditId,setCreditId]=useState('');
 const [allocationId,setAllocationId]=useState('');
 const [creditKind,setCreditKind]=useState('overpayment');
 const recover=async()=>{
  setBusy(true);
  try {
   const body={action:'recover-credit-allocation',transactionId:recovery.id,creditId,allocationId,creditKind};
   const preview=await supabase.functions.invoke('xero-sync',{body});
   if(preview.error)throw new Error(await getSupabaseFunctionErrorMessage(preview.error,'Could not verify allocation'));
   if(!preview.data?.verified)throw new Error('Xero did not confirm the allocation.');
   if(!window.confirm(`Xero confirms an existing $${(preview.data.evidence.amountCents/100).toFixed(2)} allocation to this flight invoice. Attach it to this receipt? No additional credit will be spent.`))return;
   const saved=await supabase.functions.invoke('xero-sync',{body:{...body,confirm:true}});
   if(saved.error)throw new Error(await getSupabaseFunctionErrorMessage(saved.error,'Could not save recovery'));
   setRecovery(null);toast.success('Existing allocation recovered. No new payment made.');void load();
  }catch(e:any){toast.error(e.message);}finally{setBusy(false);}
 };

 const load=useCallback(async()=>{
  setLoading(true);setError('');
  try {
   const [a,b]=await Promise.all([
    supabase.from('payment_reconciliation_cases').select('*,member:user_id(name)').eq('status',showResolved?'resolved':'open').eq('mode','live').order('updated_at',{ascending:false}).limit(200),
    supabase.from('account_transactions').select('id,flight_log_id,amount,description,xero_sync_status,xero_sync_error,xero_invoice_id,xero_payment_id,payment_methods(system_key)').in('xero_sync_status',['needs_review','syncing']).not('is_test_mode','is',true).or('stripe_mode.is.null,stripe_mode.neq.test').order('created_at',{ascending:false}).limit(200)
   ]);
   if(a.error)throw a.error;if(b.error)throw b.error;
   setCases(a.data||[]);setTransactions(b.data||[]);
  }catch(e:any){setError(e.message);}finally{setLoading(false);}
 },[showResolved]);
 useEffect(()=>{void load();},[load]);
 const resolve=async()=>{
  if(!window.confirm('Confirm you checked the provider outcome and completed any required Xero adjustment. This records your reconciliation; it does not issue a refund or change prepaid credit.'))return;
  setBusy(true);
  const {error}=await supabase.rpc('resolve_payment_reconciliation',{p_case_id:selected.id,p_note:note,p_accounting_reference:reference,p_expected_updated_at:selected.updated_at});
  setBusy(false);
  if(error){toast.error(error.message);return;}
  setSelected(null);toast.success('Reconciliation saved in history.');void load();
 };
 return <section className="space-y-4">
  <div className="flex flex-wrap items-start justify-between gap-3">
   <div>
    <h3 className="font-semibold">Refunds and disputes</h3>
    <p className="mt-1 text-sm text-gray-600 dark:text-slate-300">Review the provider outcome, make any required adjustment in Xero, then record the reconciliation here.</p>
   </div>
   <button type="button" disabled={loading} onClick={() => void load()} className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-gray-200 px-3 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-50 dark:border-slate-700 dark:text-blue-300 dark:hover:bg-slate-800">
    <RefreshCw className="h-4 w-4" aria-hidden="true" /> Refresh
   </button>
  </div>
  <label className="flex gap-2 text-sm"><input type="checkbox" checked={showResolved} onChange={e=>setShowResolved(e.target.checked)}/>Show resolved cases</label>
  {error&&<p role="alert" className="text-red-700">{error}</p>}
  {loading ? <PortalSectionLoader compact message="Loading reconciliation cases" /> : !cases.length && !error ? <p className="rounded-lg bg-gray-50 p-3 text-sm text-gray-600 dark:bg-slate-800 dark:text-slate-300">No {showResolved ? 'resolved' : 'open'} provider cases.</p> : cases.map(c => <article key={c.id} className="space-y-2 rounded-xl border border-gray-200 p-4 dark:border-slate-700">
   <div className="flex flex-wrap justify-between gap-2"><strong>{c.member?.name ? `${c.member.name} · ` : ''}{c.kind==='refund'?'Refund':'Dispute'} · {(c.amount_cents/100).toFixed(2)} {c.currency.toUpperCase()}</strong><span>{c.mode.toUpperCase()} · {c.provider_status}</span></div>
   <p className="break-all text-sm">{c.object_id} · {new Date(c.updated_at).toLocaleString('en-AU')}</p>
   <p className="text-sm">{c.flight_log_id?`Flight: ${c.flight_log_id}`:c.invoice_id?`Invoice: ${c.invoice_id}`:'Unmatched payment — identify the original sale before resolving.'}</p>
   {c.resolution&&<p className="text-sm">{c.resolution} · {c.accounting_reference}</p>}
   <div className="flex gap-4"><button className="text-sm font-semibold text-blue-700 dark:text-blue-300" onClick={async()=>{const {data,error}=await supabase.from('payment_reconciliation_history').select('*').eq('case_id',c.id).order('created_at',{ascending:false});if(error)toast.error(error.message);else setHistory(data||[]);}}>History</button>
   {c.status==='open'&&<button className="text-sm font-semibold text-blue-700 dark:text-blue-300" onClick={()=>{setSelected(c);setNote('');setReference('');}}>Record reconciliation</button>}</div>
  </article>)}
  <h3 className="border-t border-gray-200 pt-4 font-semibold dark:border-slate-700">Payments needing Xero reconciliation</h3>
  <p className="text-sm text-gray-600">Do not retry an uncertain prepaid allocation: Xero may already have applied it. Verify the existing allocation before collecting again. Showing up to 200 recent exceptions.</p>
  {!loading && !error && transactions.length === 0 && <p className="rounded-lg bg-gray-50 p-3 text-sm text-gray-600 dark:bg-slate-800 dark:text-slate-300">No payments need Xero reconciliation.</p>}
  {!loading && !error && transactions.map(t=><div key={t.id} className="rounded border p-3 text-sm"><strong>${Number(t.amount).toFixed(2)} · {t.description}</strong><p className="break-words">{t.xero_sync_error||'Processing or awaiting confirmation from Xero.'}</p><p className="text-gray-500">Transaction: {t.id}</p>{t.payment_methods?.system_key==='pilot_account' && !t.xero_payment_id && <button className="mt-2 text-blue-700" onClick={()=>{setRecovery(t);setCreditId('');setAllocationId('');}}>Verify existing prepaid allocation</button>}</div>)}
  {recovery&&<div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"><div role="dialog" aria-modal="true" aria-label="Verify existing allocation" className="w-full max-w-lg space-y-4 rounded-xl bg-white p-5"><h3 className="font-semibold">Verify existing prepaid allocation</h3><p className="text-sm">Enter the existing Xero allocation identifiers. The portal checks the member, invoice and full receipt amount without creating or deleting any Xero payments.</p><label className="block text-sm">Credit type<select className="block w-full rounded border p-2" value={creditKind} onChange={e=>setCreditKind(e.target.value)}><option value="overpayment">Overpayment</option><option value="prepayment">Prepayment</option></select></label><label className="block text-sm">Xero credit ID<input className="block w-full rounded border p-2" value={creditId} onChange={e=>setCreditId(e.target.value)}/></label><label className="block text-sm">Xero allocation ID<input className="block w-full rounded border p-2" value={allocationId} onChange={e=>setAllocationId(e.target.value)}/></label><button disabled={busy||!creditId||!allocationId} className="rounded bg-blue-700 p-2 text-white disabled:opacity-50" onClick={()=>void recover()}>Verify with Xero</button><button disabled={busy} className="ml-3" onClick={()=>setRecovery(null)}>Close</button></div></div>}
  {(selected||history)&&<div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"><div role="dialog" aria-modal="true" aria-label={history?'Reconciliation history':'Record reconciliation'} className="max-h-[calc(var(--portal-viewport-height)*0.85)] w-full max-w-xl overflow-auto rounded-xl bg-white p-5 space-y-4"><h3 className="font-semibold">{history?'Reconciliation history':'Record reconciliation'}</h3>
   {history?history.map(h=><div key={h.id} className="border-b pb-2 text-sm"><p>{new Date(h.created_at).toLocaleString('en-AU')}</p><pre className="whitespace-pre-wrap break-all">{JSON.stringify(h.detail,null,2)}</pre></div>):<><p className="text-sm">Complete any refund, credit note or settlement adjustment in Stripe/Xero first. Record the reference and explain the outcome here.</p><label className="block text-sm">Xero reference, or why no adjustment is needed<input className="mt-1 w-full rounded border p-2" value={reference} onChange={e=>setReference(e.target.value)}/></label><label className="block text-sm">Reconciliation explanation<textarea className="mt-1 w-full rounded border p-2" value={note} onChange={e=>setNote(e.target.value)}/></label><button disabled={busy||note.trim().length<10||reference.trim().length<3} className="rounded bg-blue-700 px-3 py-2 text-white disabled:opacity-50" onClick={()=>void resolve()}>Save reconciliation</button></>}
   <button disabled={busy} className="ml-3 text-sm" onClick={()=>{setSelected(null);setHistory(null);}}>Close</button>
  </div></div>}
 </section>;
}
