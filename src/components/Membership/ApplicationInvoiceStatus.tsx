import {ExternalLink, RefreshCw, AlertCircle} from 'lucide-react';
import React, {useEffect, useState} from 'react';
import {supabase} from '../../lib/supabase';
import { useFinancialProviders } from '../../context/financialProviderState';

type Row = {applicant?: {name:string}; application_id:string; status:string; invoice_number:string|null; invoice_status:string|null; amount:number; amount_outstanding:number|null; email_status:string; online_invoice_url:string|null; error:string|null; emailed_at:string|null; invoice_last_checked_at:string|null};
export function ApplicationInvoiceStatus({applicationId, admin=false, compact=false}: {applicationId?:string; admin?:boolean; compact?:boolean}) {
 const { capabilities } = useFinancialProviders();
 const [rows,setRows]=useState<Row[]>([]), [error,setError]=useState('');
 const [refreshKey,setRefreshKey]=useState(0), [checking,setChecking]=useState(false);
 useEffect(()=>{
  let cancelled=false, inFlight=false, lastAttempt=0;
  const load=async(checkXero=false)=>{
   if(inFlight)return;
   inFlight=true;
   let refreshError='';
   try {
    if(checkXero && applicationId && capabilities.xero.accountingAvailable && Date.now()-lastAttempt>=60_000){
     lastAttempt=Date.now();setChecking(true);
     const {data,error:failure}=await supabase.functions.invoke('member-xero-balance',{body:{action:'application-invoice-status',applicationId}});
     if(failure||data?.connected===false)refreshError='Could not check Xero just now. The last saved invoice status is shown below.';
    }
    let query=supabase.from('membership_application_billing').select('application_id,status,invoice_number,invoice_status,amount,amount_outstanding,email_status,online_invoice_url,error,emailed_at,invoice_last_checked_at,applicant:users!membership_application_billing_user_id_fkey(name)').order('created_at',{ascending:false});
    if(applicationId)query=query.eq('application_id',applicationId);
    else if(admin)query=query.or('status.eq.needs_review,email_status.in.(failed,unknown,sending)').limit(50);
    const {data,error:failure}=await query;
    if(cancelled)return;
    if(failure)setError('Invoice status could not load. Refresh to try again.');
    else{setRows((data||[]) as unknown as Row[]);setError(refreshError);}
   } catch {if(!cancelled)setError('Invoice status could not be refreshed. Please try again.');}
   finally{inFlight=false;if(!cancelled)setChecking(false);}
  };
  void load(true);
  const timer=window.setInterval(()=>void load(),30000);
  const onFocus=()=>{if(document.visibilityState==='visible')void load(true);};
  window.addEventListener('focus',onFocus);
  document.addEventListener('visibilitychange',onFocus);
  return()=>{cancelled=true;window.clearInterval(timer);window.removeEventListener('focus',onFocus);document.removeEventListener('visibilitychange',onFocus);};
 },[applicationId,admin,capabilities.xero.accountingAvailable,refreshKey]);
 if(compact) {
  const row=rows[0];
  const paid=row?.invoice_status==='PAID'&&Number(row.amount_outstanding)===0;
  const noFee=row?.status==='no_fee';
  const needsReview=row?.status==='needs_review'||['VOIDED','DELETED'].includes(row?.invoice_status||'');
  const label=needsReview?'Needs review':paid?'Paid':noFee?'No fee':row?.invoice_number?'Unpaid':checking?'Checking…':'Invoice pending';
  let url:string|undefined;try{const u=new URL(row?.online_invoice_url||'');if(u.protocol==='https:'&&u.hostname.endsWith('.xero.com'))url=u.toString();}catch{ /* This optional value could not be read. */ }
  return <div className="space-y-2">
   <div className="flex items-center justify-between gap-4 sm:justify-end">
    <span className="text-xl font-semibold tabular-nums text-slate-950">{row?new Intl.NumberFormat('en-AU',{style:'currency',currency:'AUD'}).format(Number(row.amount)):'—'}</span>
    <span className={`whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${paid||noFee?'bg-emerald-50 text-emerald-800':row?.invoice_number||needsReview?'bg-amber-50 text-amber-800':'bg-slate-100 text-slate-600'}`}>{label}</span>
   </div>
   <div className="flex min-h-9 items-center justify-between gap-2 sm:justify-end">
    {url&&<a href={url} target="_blank" rel="noopener noreferrer" title={row?.invoice_number||'View invoice'} className="inline-flex min-h-9 items-center gap-1 text-xs font-medium text-blue-700 hover:underline">View invoice<ExternalLink className="h-3 w-3" /></a>}
    {error&&<span role="status" title={error} className="inline-flex items-center gap-1 text-xs text-amber-800"><AlertCircle className="h-3.5 w-3.5" />Last saved status</span>}
    <button type="button" aria-label="Refresh payment status" title={checking?'Checking Xero…':'Refresh payment status'} disabled={checking} onClick={()=>setRefreshKey(value=>value+1)} className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${checking?'animate-spin':''}`} /></button>
   </div>
   {needsReview&&<p className="text-xs text-amber-800 sm:text-right">Invoice needs staff review.</p>}
  </div>;
 }
 if(!rows.length&&(!admin||(!error&&!checking)))return null;
 return <div className="space-y-3">
  {admin&&error&&<p role="status" className="text-sm text-amber-800">{error}</p>}
  {applicationId&&capabilities.xero.accountingAvailable&&<button type="button" disabled={checking} onClick={()=>setRefreshKey(value=>value+1)} className="min-h-10 rounded-lg border border-blue-200 px-3 py-2 text-sm font-semibold text-blue-800 disabled:opacity-50">{checking?'Checking payment status…':'Refresh payment status'}</button>}
  {rows.map(row=>{
   const paid=row.invoice_status==='PAID'&&Number(row.amount_outstanding)===0;
   const cancelledInvoice=['VOIDED','DELETED'].includes(row.invoice_status||'');
   let url:string|undefined;try{const u=new URL(row.online_invoice_url||'');if(u.protocol==='https:'&&u.hostname.endsWith('.xero.com'))url=u.toString();}catch{ /* This optional value could not be read. */ }
   return <section key={row.application_id} className="rounded-2xl border border-blue-200 bg-blue-50 p-5 text-blue-950">
    <h3 className="font-bold">{admin&&row.applicant?.name?`${row.applicant.name} · `:''}Membership application invoice {row.invoice_number||''}</h3>
    <p className="mt-2 text-lg font-bold">{cancelledInvoice?'Invoice cancelled — staff review required':paid?'Paid':row.status==='no_fee'?'No fee required':row.invoice_number?`$${Number(row.amount_outstanding??row.amount).toFixed(2)} unpaid`:'Invoice being prepared'}</p>
    <p className="mt-2 text-sm leading-6">Payment and membership approval are separate. Your application status is shown independently.</p>
    {row.invoice_last_checked_at&&<p className="mt-2 text-xs">Payment status checked {new Date(row.invoice_last_checked_at).toLocaleString('en-AU')}.</p>}
    {row.email_status==='sent'&&<p className="mt-2 text-xs">Invoice email sent {row.emailed_at?new Date(row.emailed_at).toLocaleString('en-AU'):''}.</p>}
    {['queued','processing'].includes(row.status)&&<p className="mt-2 text-sm">Your application is saved. We’ll email you when the invoice is ready.</p>}
    {(row.status==='needs_review'||['failed','unknown','sending'].includes(row.email_status))&&<p className="mt-2 text-sm text-amber-900">{admin?row.error||'Email delivery needs review.':'The club is checking your invoice or email delivery. You do not need to submit another application.'}</p>}
    {url&&<a href={url} target="_blank" rel="noopener noreferrer" className="mt-4 inline-flex rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white">View invoice and payment instructions</a>}
   </section>;
  })}
 </div>;
}
