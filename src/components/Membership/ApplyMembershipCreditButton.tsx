import React, { useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { getSupabaseFunctionErrorMessage } from '../../lib/supabaseFunctionErrors';
import { clearXeroReadCache } from '../../lib/xeroReadCache';
import { MembershipFinancialPeriod } from '../../types';

type Preview = { requestId:string; invoiceId:string; invoiceNumber:string; amountDue:number; availableCredit:number; maximumAmount:number };
const currency=(value:number)=>new Intl.NumberFormat('en-AU',{style:'currency',currency:'AUD'}).format(value);
export function ApplyMembershipCreditButton({period,memberName,onApplied}:{period:MembershipFinancialPeriod;memberName:string;onApplied:()=>Promise<unknown>}) {
  const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[result,setResult]=useState('');
  const [preview,setPreview]=useState<Preview|null>(null),[amount,setAmount]=useState('');
  const submitting=useRef(false);
  async function invoke(body:Record<string,unknown>) {
    const {data,error:failure}=await supabase.functions.invoke('xero-sync',{body:{...body,periodId:period.id}});
    if(failure)throw new Error(await getSupabaseFunctionErrorMessage(failure,'Could not check or apply prepaid credit.'));
    if(data?.error)throw new Error(data.error);
    return data;
  }
  async function show() {
    if(submitting.current)return;
    submitting.current=true;setOpen(true);setBusy(true);setError('');setResult('');setPreview(null);
    try{const data=await invoke({action:'preview-membership-credit'});setPreview(data);setAmount(Number(data.maximumAmount).toFixed(2));}
    catch(e){setError(e instanceof Error?e.message:'Could not load prepaid credit.');}
    finally{submitting.current=false;setBusy(false);}
  }
  async function apply() {
    if(submitting.current || !preview)return;
    submitting.current=true;setBusy(true);setError('');
    try{
      const data=await invoke({action:'apply-membership-credit',requestId:preview.requestId,invoiceId:preview.invoiceId,expectedDue:preview.amountDue,amount:Number(amount),confirm:true});
      setResult(`${currency(data.applied)} prepaid credit applied. ${data.remaining>0?`${currency(data.remaining)} remains unpaid.`:'The invoice is fully paid.'}`);
      clearXeroReadCache();await onApplied();
    }catch(e){setError(e instanceof Error?e.message:'Could not apply prepaid credit.');setPreview(null);}
    finally{submitting.current=false;setBusy(false);}
  }
  const valid=!!preview && Number(amount)>0 && Number(amount)<=preview.maximumAmount && /^\d+(\.\d{1,2})?$/.test(amount);
  return <>
    <button type="button" onClick={()=>void show()} className="rounded-lg border border-blue-300 px-2.5 py-1.5 text-xs font-bold text-blue-800 hover:bg-blue-50">Apply prepaid credit</button>
    {open && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label="Apply prepaid credit">
      <div className="w-full max-w-lg space-y-4 rounded-2xl bg-white p-6 text-left shadow-xl">
        <h2 className="text-lg font-bold text-slate-950">Apply prepaid credit</h2>
        <p className="text-sm text-slate-700">{memberName} · Membership {period.financialYearStart.slice(0,4)}/{period.financialYearEnd.slice(2,4)}</p>
        {busy&&!preview&&!result&&<p role="status" className="text-sm text-slate-600">Checking the latest invoice and prepaid credit in Xero…</p>}
        {preview&&!result&&<>
          <dl className="space-y-2 rounded-xl bg-slate-50 p-4 text-sm"><div className="flex justify-between gap-4"><dt>Invoice {preview.invoiceNumber}</dt><dd className="font-semibold">{currency(preview.amountDue)} unpaid</dd></div><div className="flex justify-between gap-4"><dt>Available prepaid credit</dt><dd className="font-semibold">{currency(preview.availableCredit)}</dd></div></dl>
          <label className="block text-sm font-semibold">Credit to apply ($)<input type="number" inputMode="decimal" min="0.01" max={preview.maximumAmount} step="0.01" value={amount} disabled={busy} onChange={e=>setAmount(e.target.value)} className="mt-1 w-full rounded-lg border p-2" /></label>
          {valid&&<p className="text-sm text-slate-700">Remaining invoice balance: <strong>{currency(preview.amountDue-Number(amount))}</strong></p>}
          {preview.maximumAmount<=0&&<p className="text-sm text-amber-800">{preview.amountDue<=0?'This invoice is already paid.':'There is no available prepaid credit to apply.'}</p>}
          <p className="text-sm text-slate-600">Confirming uses this member’s existing Xero overpayments or prepayments. Any shortfall stays unpaid. No card is charged and automatic billing stays off.</p>
        </>}
        {error&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        {result&&<p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{result}</p>}
        <div className="flex justify-end gap-2"><button type="button" disabled={busy} onClick={()=>setOpen(false)} className="rounded-lg border px-4 py-2 text-sm">{result||error?'Close':'Cancel'}</button>{preview&&!result&&<button type="button" disabled={busy||!valid} onClick={()=>void apply()} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy?'Applying…':'Confirm and apply credit'}</button>}</div>
      </div>
    </div>}
  </>;
}
