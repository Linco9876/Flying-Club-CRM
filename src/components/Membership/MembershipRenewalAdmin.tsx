import React, { useState } from 'react';
import { supabase } from '../../lib/supabase';

export function MembershipRenewalAdmin() {
  const [data,setData]=useState<any>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function preview(){setBusy(true);setError('');try{const {data:result,error:failure}=await supabase.functions.invoke('membership-renewals',{body:{action:'preview'}});if(failure||result?.error)throw new Error(result?.error||failure?.message);setData(result);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  async function toggle(){setBusy(true);try{const {data:result,error:failure}=await supabase.functions.invoke('membership-renewals',{body:{action:'configure',enabled:!data.settings.renewal_automation_enabled}});if(failure||result?.error)throw new Error(result?.error||failure?.message);await preview();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  return <section className="rounded-xl border border-blue-200 bg-white p-5">
    <h2 className="font-bold">Annual renewal preview and exceptions</h2>
    <p className="mt-1 text-sm text-slate-600">Review current members, estimated annual fees, missing contact details and delivery or payment problems. Previewing does not issue invoices or send messages.</p>
    <button className="mt-3 rounded border px-3 py-2 text-sm font-semibold" disabled={busy} onClick={()=>void preview()}>{busy?'Loading…':'Preview renewals'}</button>
    {error&&<p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    {data&&<>
      {data.readiness && <p className="mt-3 text-sm">Email {data.readiness.emailConfigured?"configured":"not configured"} · SMS {data.readiness.smsConfigured?"configured":"not configured"} · Billing worker {data.readiness.billingWorkerConfigured?"configured":"not configured"}</p>}
      <p className="mt-3 text-sm">Automation {data.settings.renewal_automation_enabled?'enabled':'paused'} from {data.settings.renewal_automation_start_date}. Invoice {data.settings.renewal_invoice_lead_days} days before renewal; automatic payment on the due date. Final notice: five days before the cancellation deadline.</p>
      <button className="my-3 rounded border px-3 py-1 text-sm" disabled={busy} onClick={()=>void toggle()}>{data.settings.renewal_automation_enabled?'Pause annual automation':'Enable annual automation'}</button>
      <p className="mb-3 text-sm">{data.members.length} current members · Estimated membership fees ${data.members.reduce((sum:number,m:any)=>sum+Number(m.fee||0),0).toFixed(2)} before waivers, class changes and donations.</p>
      <div className="max-h-96 overflow-auto"><table className="w-full text-left text-sm"><thead><tr><th className="p-2">Member</th><th className="p-2">Annual fee</th><th className="p-2">Review</th></tr></thead><tbody>{data.members.map((m:any)=>{
        const issues=[m.missingEmail?'Email missing':'',m.missingPhone?'Mobile/phone missing':'',m.missingXeroLink?'Xero contact not linked':'',...m.periods.map((p:any)=>p.renewal_error||p.billing_sync_error||''),...m.deliveries.filter((d:any)=>['failed','unknown','sending'].includes(d.status)).map((d:any)=>`${d.channel} ${d.stage}: ${d.error||d.status}`)].filter(Boolean);
        return <tr key={m.id} className="border-t"><td className="p-2">{m.name}<br/><span className="text-xs text-slate-500">{m.membershipClass}</span></td><td className="p-2">{m.exempt?'Fee exempt':`$${Number(m.fee||0).toFixed(2)}`}</td><td className="p-2">{issues.join('; ')||'No issues identified'}</td></tr>;
      })}</tbody></table></div>
    </>}
  </section>;
}
