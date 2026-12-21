import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { priceFlightChargeSplit, type FlightChargeSplit } from '../../utils/flightChargeSplit';
import toast from 'react-hot-toast';
import type { useBillingAccounts } from '../../hooks/useBillingAccounts';
import { InvoiceAmounts, InvoiceReviewDialog, invoiceAction, invoiceField, invoiceMoney, invoicePrimary } from './InvoiceReviewControls';
import { FlightObservations } from './FlightObservations';
import { FlightChargeSplitEditor } from '../Bookings/FlightChargeSplitEditor';

const isReceiptMethod = (key: string | undefined) => key !== 'stripe_card' && key !== 'pilot_account';

interface Request { id: string; student_id: string; start_time: string; flight_duration: number; observations?: string | null; charge_split: FlightChargeSplit; charge_split_gross: number; charge_split_status: string; student: {name: string} | null; }
export function FlightChargeSplitApprovals({ billing, allowCollection = true }: { billing: ReturnType<typeof useBillingAccounts>; allowCollection?: boolean }) {
  const [rows, setRows] = useState<Request[]>([]);
  const [methods, setMethods] = useState<Record<string,string>>({});
  const [methodKeys, setMethodKeys] = useState<Record<string,string>>({});
  const [transactions, setTransactions] = useState<{flight_log_id:string;payment_method_id:string;amount:number;verified_status:string}[]>([]);
  const [busy, setBusy] = useState('');
  const [paymentLinks, setPaymentLinks] = useState<Record<string,string>>({});
  const [editing, setEditing] = useState<{id:string;plan:FlightChargeSplit|null}|null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [splitToApprove, setSplitToApprove] = useState<{ row: Request; memberCents: number }>();
  const [payment, setPayment] = useState<{ row: Request; methodId: string; amount: number }>();
  const [reference, setReference] = useState('');
  const [showApproved, setShowApproved] = useState(false);
  const load = useCallback(async () => {
    setLoading(true); setError('');
    const [requests, payments] = await Promise.all([
      supabase.from('flight_logs').select('id,student_id,start_time,flight_duration,observations,charge_split,charge_split_gross,charge_split_status,student:users!flight_logs_student_id_fkey(name)').eq('charge_split_status', showApproved ? 'approved' : 'pending').order('start_time', { ascending: false }).limit(100),
      supabase.from('payment_methods').select('id,name,system_key'),
    ]);
    if (requests.error || payments.error) setError(requests.error?.message || payments.error!.message);
    else {
      const {data: notes,error:notesError}=requests.data.length ? await supabase.from('flight_charge_split_notes').select('flight_log_id,reasons').in('flight_log_id',requests.data.map(r=>r.id)) : {data:[],error:null};
      if(notesError)setError(notesError.message);
      const reasonMap=new Map((notes||[]).map(n=>[n.flight_log_id,n.reasons]));
      setRows((requests.data as unknown as Request[]).map(row=>({...row,charge_split:{...row.charge_split,allocations:row.charge_split.allocations.map((r,i)=>({...r,reason:reasonMap.get(row.id)?.[i] || r.reason}))}})));
      setMethods(Object.fromEntries((payments.data || []).map(m => [m.id,m.name])));
      setMethodKeys(Object.fromEntries((payments.data || []).map(m => [m.id,m.system_key || 'manual'])));
      const {data: tx,error:txError}=requests.data.length ? await supabase.from('account_transactions').select('flight_log_id,payment_method_id,amount,verified_status').in('flight_log_id',requests.data.map(r=>r.id)).eq('type','flight_charge').neq('verified_status','rejected') : {data:[],error:null};
      if(txError)setError(txError.message); else setTransactions(tx || []);
    }
    setLoading(false);
  }, [showApproved]);
  useEffect(() => { void load(); }, [load]);
  const approve = async (row: Request) => {
    setBusy(row.id);
    const { error } = await supabase.rpc('approve_flight_charge_split', { p_flight_log_id: row.id });
    if (error) toast.error(error.message);
    else {
      setSplitToApprove(undefined);
      toast.success('Split approved. Review the member charge in Flight invoices.');
      await load();
    }
    setBusy('');
  };
  const collect = async (row: Request, methodId: string, amount: number) => {
    const key=methodKeys[methodId];
    if (isReceiptMethod(key) && !reference.trim()) return;
    setBusy(row.id);
    try {
      if(key==='pilot_account')await billing.applyPilotAccountPayment(row.id,amount);
      else if(key==='stripe_card') {
        const result=await billing.createFlightPaymentCheckout(row.id,amount);
        setPaymentLinks(current=>({...current,[row.id]:result.checkoutUrl}));
      } else {
        const {error}=await supabase.from('account_transactions').insert({flight_log_id:row.id,user_id:row.student_id,type:'flight_charge',amount,payment_method_id:methodId,verified_status:'verified',description:`Approved split receipt — ${reference.trim()}`});
        if(error)throw error;
        toast.success('Receipt recorded. Xero reconciliation remains separate.');
      }
      setPayment(undefined);
    } catch(e) { toast.error((e as Error).message); setPayment(undefined); }
    finally { await load(); setBusy(''); }
  };
  const saveRevision=async(row:Request)=>{
    if(!editing?.plan)return;
    try {
      priceFlightChargeSplit(editing.plan,Number(row.flight_duration),Number(row.charge_split_gross));
      setBusy(row.id);
      const {data,error}=await supabase.from('flight_logs').update({charge_split:editing.plan}).eq('id',row.id).eq('charge_split_status','pending').select('id');
      if(error)throw error;
      if(!data?.length)throw new Error('This request changed. Refresh before editing.');
      setEditing(null);toast.success('Split revised. Admin approval is still required.');await load();
    }catch(e){toast.error((e as Error).message);}finally{setBusy('');}
  };
  return <section className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-semibold">Split charge approvals</h2><p className="text-sm text-gray-500">Pending requests cannot be invoiced or charged. Approval preserves the complete flight time.</p></div><button type="button" className="rounded-lg border px-4 py-2" onClick={() => setShowApproved(!showApproved)}>{showApproved ? 'Show pending' : 'Show approved'}</button></div>
    {loading ? <p>Loading requests…</p> : error ? <p role="alert">{error} <button onClick={() => void load()}>Retry</button></p> : rows.length === 0 ? <p>No {showApproved ? 'approved' : 'pending'} split requests.</p> : rows.map(row => {
      let pricing: ReturnType<typeof priceFlightChargeSplit> | undefined;
      let pricingError = '';
      try { pricing = priceFlightChargeSplit(row.charge_split, Number(row.flight_duration), Number(row.charge_split_gross)); } catch(e) { pricingError = (e as Error).message; }
      return <article key={row.id} className="space-y-3 rounded-xl border border-gray-200 p-4 dark:border-gray-700">
        <h3 className="font-semibold">{row.student?.name || 'Member'} · {new Date(row.start_time).toLocaleDateString('en-AU', {timeZone:'Australia/Sydney'})} · {Number(row.flight_duration).toFixed(1)} hours</h3>
        <FlightObservations observations={row.observations} />
        {pricingError ? <p role="alert">{pricingError}</p> : <><div className="overflow-auto"><table className="w-full text-left text-sm"><thead><tr><th className="py-2">Allocation</th><th>Hours / amount</th><th>Charge</th><th>Reason</th></tr></thead><tbody>{pricing!.rows.map((r,i) => <tr key={i}><td className="py-2">{r.destination === 'payment' ? methods[r.paymentMethodId!] || 'Payment method' : {maintenance:'Maintenance',bfc_ops:'BFC Operations',complimentary:'Complimentary'}[r.destination]}</td><td>{r.value} {row.charge_split.basis === 'hours' ? 'hr' : 'AUD'}</td><td>${r.amount.toFixed(2)}</td><td>{r.reason || '—'}</td></tr>)}</tbody></table></div><p className="font-semibold">Member ${pricing!.memberAmount.toFixed(2)} · Club-funded ${(Number(row.charge_split_gross)-pricing!.memberAmount).toFixed(2)}</p></>}
        {!showApproved && <button disabled={Boolean(busy) || Boolean(pricingError)} type="button" onClick={() => { if (pricing) setSplitToApprove({ row, memberCents: Math.round(pricing.memberAmount * 100) }); }} className="rounded-lg bg-blue-600 px-4 py-2 font-semibold text-white disabled:opacity-50">{busy===row.id?'Approving…':'Approve split charges'}</button>}
        {!showApproved && <button type="button" className="ml-3 rounded-lg border px-4 py-2" disabled={Boolean(busy)} onClick={()=>setEditing({id:row.id,plan:row.charge_split})}>Edit split</button>}
        {editing?.id===row.id&&<div><FlightChargeSplitEditor value={editing.plan} onChange={plan=>setEditing({id:row.id,plan})} hours={Number(row.flight_duration)} gross={Number(row.charge_split_gross)} methods={Object.entries(methods).map(([id,name])=>({id,name}))}/><div className="mt-2 flex gap-3"><button className="rounded-lg bg-blue-600 px-3 py-2 text-white" disabled={Boolean(busy)||!editing.plan} onClick={()=>void saveRevision(row)}>Save revised split</button><button onClick={()=>setEditing(null)}>Cancel editing</button></div></div>}
        {paymentLinks[row.id] && <div className="flex gap-4 text-sm"><a className="text-blue-600 underline" href={paymentLinks[row.id]} target="_blank" rel="noopener noreferrer">Open secure payment link</a><button type="button" onClick={()=>void navigator.clipboard.writeText(paymentLinks[row.id]).then(()=>toast.success('Payment link copied')).catch(()=>toast.error('Could not copy. Open the link and copy its address.'))}>Copy payment link</button></div>}
        {showApproved && pricing && pricing.memberAmount > 0 && <Link className={invoiceAction}
          to={`/financial-dashboard?view=flight-invoices&flight=${encodeURIComponent(row.id)}`}>Review member invoice</Link>}
        {allowCollection && showApproved && pricing && <div className="flex flex-wrap gap-2">{[...new Set(pricing.rows.filter(r=>r.destination==='payment').map(r=>r.paymentMethodId!))].map(methodId=>{
          const allocated=pricing!.rows.filter(r=>r.paymentMethodId===methodId&&r.destination==='payment').reduce((s,r)=>s+r.amount,0);
          const tx=transactions.filter(t=>t.flight_log_id===row.id&&t.payment_method_id===methodId);
          const reserved=tx.reduce((s,t)=>s+Number(t.amount),0);
          const remaining=Math.max(0,Math.round((allocated-reserved)*100)/100);
          return <div key={methodId} className="rounded-lg border p-3 text-sm"><p>{methods[methodId]} · ${allocated.toFixed(2)}</p>{tx.some(t=>t.verified_status==='pending')&&<p className="text-amber-700">Awaiting payment confirmation. Resolve in Transactions / Xero Sync.</p>}{remaining>0?<button type="button" disabled={Boolean(busy)} className="mt-2 rounded bg-blue-600 px-3 py-2 text-white disabled:opacity-50" onClick={() => { setReference(''); setPayment({ row, methodId, amount: remaining }); }}>{methodKeys[methodId]==='stripe_card'?'Create payment link':methodKeys[methodId]==='pilot_account'?'Apply Xero credit':'Record received payment'} · ${remaining.toFixed(2)}</button>:<p>Allocation recorded</p>}</div>;
        })}</div>}
      </article>;
    })}
    {splitToApprove && <InvoiceReviewDialog title="Review split charges" subtitle={splitToApprove.row.student?.name || 'Member'}
      busy={Boolean(busy)} onClose={() => setSplitToApprove(undefined)}>
      <InvoiceAmounts rows={[
        { label: 'Member charge', cents: splitToApprove.memberCents },
        { label: 'Club-funded portion', cents: Math.round(Number(splitToApprove.row.charge_split_gross) * 100) - splitToApprove.memberCents },
      ]} />
      <p>After approval, review the member charge in Flight invoices.</p>
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={invoiceAction} disabled={Boolean(busy)} onClick={() => setSplitToApprove(undefined)}>Cancel</button>
        <button type="button" className={invoicePrimary} disabled={Boolean(busy)} onClick={() => void approve(splitToApprove.row)}>Approve split charges</button>
      </div>
    </InvoiceReviewDialog>}
    {payment && <InvoiceReviewDialog title="Review split payment" subtitle={payment.row.student?.name || 'Member'}
      busy={Boolean(busy)} onClose={() => setPayment(undefined)}>
      <InvoiceAmounts rows={[{ label: methods[payment.methodId] || 'Payment allocation', cents: Math.round(payment.amount * 100) }]} />
      {isReceiptMethod(methodKeys[payment.methodId]) && <label className="block font-medium">
        Receipt or bank reference for the payment received
        <input value={reference} className={invoiceField} disabled={Boolean(busy)} onChange={event => setReference(event.target.value)} />
      </label>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={invoiceAction} disabled={Boolean(busy)} onClick={() => setPayment(undefined)}>Cancel</button>
        <button type="button" className={invoicePrimary}
          disabled={Boolean(busy) || (isReceiptMethod(methodKeys[payment.methodId]) && !reference.trim())}
          onClick={() => void collect(payment.row, payment.methodId, payment.amount)}>
          {methodKeys[payment.methodId] === 'pilot_account' ? `Apply ${invoiceMoney(Math.round(payment.amount * 100))} prepaid credit`
            : methodKeys[payment.methodId] === 'stripe_card' ? 'Create payment link' : 'Record received payment'}
        </button>
      </div>
    </InvoiceReviewDialog>}
    {rows.length === 100 && <p className="text-sm">Showing the most recent 100 requests.</p>}
  </section>;
}
