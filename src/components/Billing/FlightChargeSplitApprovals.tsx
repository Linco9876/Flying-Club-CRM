import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { priceFlightChargeSplit, type FlightChargeSplit } from '../../utils/flightChargeSplit';
import toast from 'react-hot-toast';
import { InvoiceAmounts, InvoiceReviewDialog, invoiceAction, invoicePrimary } from './InvoiceReviewControls';
import { FlightObservations } from './FlightObservations';
import { FlightChargeSplitEditor } from '../Bookings/FlightChargeSplitEditor';

interface Request {
  id: string; start_time: string; flight_duration: number; observations?: string | null;
  charge_split: FlightChargeSplit; charge_split_gross: number; student: { name: string } | null;
  xero_invoice_number: string | null; payment_status: string | null;
}

export function FlightChargeSplitApprovals() {
  const [rows, setRows] = useState<Request[]>([]);
  const [methods, setMethods] = useState<Record<string,string>>({});
  const [busy, setBusy] = useState('');
  const [editing, setEditing] = useState<{id:string;plan:FlightChargeSplit|null}|null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [splitToApprove, setSplitToApprove] = useState<{ row: Request; memberCents: number }>();
  const [showApproved, setShowApproved] = useState(false);
  const load = useCallback(async () => {
    setLoading(true); setError('');
    const [requests, payments] = await Promise.all([
      supabase.from('flight_logs').select('id,start_time,flight_duration,observations,charge_split,charge_split_gross,xero_invoice_number,payment_status,student:users!flight_logs_student_id_fkey(name)').eq('charge_split_status', showApproved ? 'approved' : 'pending').not('is_test_mode', 'is', true).or('stripe_mode.is.null,stripe_mode.neq.test').order('start_time', { ascending: false }).limit(100),
      supabase.from('payment_methods').select('id,name,system_key'),
    ]);
    if (requests.error || payments.error) setError(requests.error?.message || payments.error!.message);
    else {
      const {data: notes,error:notesError}=requests.data.length ? await supabase.from('flight_charge_split_notes').select('flight_log_id,reasons').in('flight_log_id',requests.data.map(r=>r.id)) : {data:[],error:null};
      if(notesError)setError(notesError.message);
      const reasonMap=new Map((notes||[]).map(n=>[n.flight_log_id,n.reasons]));
      setRows((requests.data as unknown as Request[]).map(row=>({...row,charge_split:{...row.charge_split,allocations:row.charge_split.allocations.map((r,i)=>({...r,reason:reasonMap.get(row.id)?.[i] || r.reason}))}})));
      setMethods(Object.fromEntries((payments.data || []).map(m => [m.id,m.name])));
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
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-semibold">Split charge approvals</h2><p className="text-sm text-gray-500">Approve the club and member portions here, then review and settle the member invoice in Flight invoices.</p></div><button type="button" className="rounded-lg border px-4 py-2" onClick={() => setShowApproved(!showApproved)}>{showApproved ? 'Show pending' : 'Show approved'}</button></div>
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
        {showApproved && pricing && pricing.memberAmount > 0 && <div className="flex flex-wrap items-center gap-2">
          <Link className={invoiceAction} to={`/financial-dashboard?view=flight-invoices&flight=${encodeURIComponent(row.id)}`}>
            {row.xero_invoice_number ? `View ${row.xero_invoice_number}` : 'Review member invoice'}
          </Link>
          {row.xero_invoice_number && row.payment_status === 'paid' && <span className="rounded-full bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">Paid in Xero</span>}
        </div>}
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
    {rows.length === 100 && <p className="text-sm">Showing the most recent 100 requests.</p>}
  </section>;
}
