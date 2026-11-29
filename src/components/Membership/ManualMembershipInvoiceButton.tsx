import React, { useState, useRef } from 'react';
import { supabase } from '../../lib/supabase';
import { getSupabaseFunctionErrorMessage } from '../../lib/supabaseFunctionErrors';
import { clearXeroReadCache } from '../../lib/xeroReadCache';
import { MembershipFinancialPeriod } from '../../types';

export function ManualMembershipInvoiceButton({ period, memberName, onCreated }: { period: MembershipFinancialPeriod; memberName: string; onCreated: () => Promise<unknown> }) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone:'Australia/Sydney',year:'numeric',month:'2-digit',day:'2-digit' }).format(new Date());
  const [open,setOpen] = useState(false);
  const [dueDate,setDueDate] = useState(period.dueDate > today ? period.dueDate : today);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [result,setResult] = useState('');
  const submitting = useRef(false);
  async function create() {
    if(submitting.current)return;
    submitting.current=true;setBusy(true);setError('');
    try {
      const {data,error:failure}=await supabase.functions.invoke('xero-sync',{body:{action:'manual-membership-invoice',periodId:period.id,expectedAmount:period.amountDue,dueDate,confirm:true}});
      if(failure)throw new Error(await getSupabaseFunctionErrorMessage(failure,'Could not create the membership invoice.'));
      if(data?.error)throw new Error(data.error);
      if(!data?.invoiceId)throw new Error('Xero did not confirm an invoice. Refresh before retrying.');
      setResult(`Invoice ${data.invoiceNumber || data.invoiceId} is ready in Xero. No email sent or payment taken.`);
      clearXeroReadCache();await onCreated();
    }catch(e){setError(e instanceof Error?e.message:'Could not create the membership invoice.');}
    finally{submitting.current=false;setBusy(false);}
  }
  return <>
    <button type="button" onClick={()=>{setOpen(true);setError('');}} className="rounded-lg border border-blue-300 px-2.5 py-1.5 text-xs font-bold text-blue-800 hover:bg-blue-50">Create membership invoice</button>
    {open && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label="Create membership invoice">
      <div className="w-full max-w-lg space-y-4 rounded-2xl bg-white p-6 text-left shadow-xl">
        <h2 className="text-lg font-bold text-slate-950">Create membership invoice</h2>
        <p className="text-sm text-slate-700">{memberName} · {period.financialYearStart.slice(0,4)}/{period.financialYearEnd.slice(2,4)}</p>
        <p className="text-2xl font-bold text-slate-950">{new Intl.NumberFormat('en-AU',{style:'currency',currency:'AUD'}).format(period.amountDue)}</p>
        <p className="text-xs text-slate-600">Includes the recorded membership fee{period.scholarshipContributionAmount ? ' and scholarship contribution' : ''}. Xero tax is included in this total.</p>
        <label className="block text-sm font-semibold text-slate-800">Due date<input type="date" min={today} value={dueDate} disabled={busy || !!result} onChange={e=>setDueDate(e.target.value)} className="mt-1 block w-full rounded-lg border p-2" /></label>
        <p className="text-sm text-slate-600">This creates one approved invoice in Xero and links it to this membership. It does not email the member, use credit, charge a card or enable automatic billing.</p>
        {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        {result && <p role="status" className="text-sm text-green-800">{result}</p>}
        <div className="flex justify-end gap-2"><button type="button" disabled={busy} onClick={()=>setOpen(false)} className="rounded-lg border px-4 py-2 text-sm">{result?'Close':'Cancel'}</button>
          {!result && <button type="button" disabled={busy || !dueDate || dueDate<today} onClick={()=>void create()} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy?'Creating…':'Confirm and create invoice'}</button>}
        </div>
      </div>
    </div>}
  </>;
}
