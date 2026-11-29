import React, { useEffect, useState, useRef } from 'react';
import { fetchOwnXeroInvoices, payOwnXeroInvoice, type XeroPortalInvoicesResponse } from '../../lib/xeroMemberBalance';
import { useFinancialProviders } from '../../context/financialProviderState';
import { useAuth } from '../../context/AuthContext';
import { hasAnyRole } from '../../utils/rbac';
import { supabase } from '../../lib/supabase';
import type { MembershipFinancialPeriod, MembershipPaymentPreference } from '../../types';

export function MembershipRenewalPayment({ periods, preference, onPaid }: { periods: MembershipFinancialPeriod[]; preference?: MembershipPaymentPreference | null; onPaid: () => Promise<unknown> }) {
  const { capabilities } = useFinancialProviders();
  const { user } = useAuth();
  const isAdmin = hasAnyRole(user, ['admin']);
  const [data,setData]=useState<XeroPortalInvoicesResponse | null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [donation,setDonation]=useState('');
  const [processing,setProcessing]=useState<string[]>([]);
  const generation=useRef(0);
  const ids=periods.map(p=>p.xeroInvoiceId).filter(Boolean).join(',');
  const load=async(forceRefresh=false)=>{const request=++generation.current;setError('');try{const result=await fetchOwnXeroInvoices({forceRefresh});if(request===generation.current)setData(result);}catch(e){if(request===generation.current&&isAdmin)setError((e as Error).message);}};
  useEffect(()=>{setData(null);if(ids && capabilities.xero.accountingAvailable)void load();return()=>{generation.current++;};},[ids,capabilities.xero.accountingAvailable,isAdmin]);
  const selected=new URLSearchParams(window.location.search).get('renewal');
  const eligible=periods.filter(p=>p.xeroInvoiceId && !['waived','fee_exempt','ceased'].includes(p.feeDisposition)).sort((a,b)=>a.id===selected?-1:b.id===selected?1:b.financialYearStart.localeCompare(a.financialYearStart));
  if(!ids || !capabilities.xero.accountingAvailable)return null;
  if (!isAdmin && !eligible.some(period => data?.invoices.some(invoice => invoice.invoiceId === period.xeroInvoiceId))) return null;
  const showPaymentInstructions = capabilities.billingActionsEnabled === true && capabilities.xero.postingAvailable;
  async function pay(invoiceId:string,mode:'credit_only'|'checkout'|'saved_card'){
    setBusy(true);setError('');setMessage('');
    try{
      const result=await payOwnXeroInvoice({invoiceId,useCredit:mode==='credit_only',paymentMode:mode,successUrl:`${window.location.origin}/membership?payment=success`,cancelUrl:`${window.location.origin}/membership?payment=cancelled`});
      if(result.checkoutUrl){window.location.assign(result.checkoutUrl);return;}
      setMessage(result.invoice?.amountDue===0?'Your invoice is paid. Thank you.':`Credit applied: $${Number(result.creditApplied||0).toFixed(2)}. Remaining balance: $${Number(result.amountToPay??result.invoice?.amountDue??0).toFixed(2)}. Please choose how to pay the shortfall below.`);
      await load(true);await onPaid();
    }catch(e){setError(isAdmin ? (e as Error).message : 'Could not prepare your payment. Please try again.');}finally{setBusy(false);}
  }
  async function paySavedMembership(periodId:string,expectedAmount:number){
    setBusy(true);setError('');
    try{
      const {data:result,error:failure}=await supabase.functions.invoke('membership-payment-setup',{body:{action:'pay-membership-invoice',periodId,expectedAmount}});
      if(failure||result?.error)throw new Error(result?.error||failure?.message);
      if(result.collection?.status==='processing')setProcessing(current=>[...current,periodId]);
      setMessage(result.collection?.status==='succeeded'?'Payment confirmed. Thank you.':'Your payment request is processing. Please wait for confirmation before paying again.');
      await load(true);await onPaid();
    }catch(e){setError(isAdmin ? (e as Error).message : 'Could not submit your payment. Check the invoice before trying again.');}finally{setBusy(false);}
  }
  async function saveDonation(invoiceId:string){
    setBusy(true);setError('');
    try{
      const {data:result,error:failure}=await supabase.functions.invoke('member-xero-balance',{body:{action:'membership-donation',invoiceId,amount:Number(donation)}});
      if(failure||result?.error)throw new Error(result?.error||failure?.message);
      setDonation('');setMessage('Scholarship donation updated.');await load(true);await onPaid();
    }catch(e){setError(isAdmin ? (e as Error).message : 'Could not update the donation. Please try again.');}finally{setBusy(false);}
  }
  return <section className="space-y-3 rounded-2xl border border-blue-200 bg-white p-5">
    <h2 className="text-lg font-bold">{showPaymentInstructions ? 'Review and pay your membership' : 'Membership invoices'}</h2>
    {showPaymentInstructions && <p className="text-sm text-slate-600">Choose whether to use prepaid credit. You can then choose a payment method for any shortfall. An optional donation does not affect your membership eligibility.</p>}
    {error && <p role="alert" className="text-sm text-red-700">{error} <button className="underline" onClick={()=>void load(true)}>Refresh</button></p>}
    {message && <p role="status" className="text-sm text-green-800">{message}</p>}
    {!data && !error && <p>Loading your invoice and available credit…</p>}
    {eligible.map(period=>{
      const invoice=data?.invoices.find(i=>i.invoiceId===period.xeroInvoiceId);
      if(!invoice)return isAdmin && data ? <p key={period.id} className="text-sm text-amber-800">The linked renewal invoice is not available from Xero. Contact the club to check it.</p> : null;
      if(['VOIDED','DELETED'].includes(invoice.status))return <p key={period.id}>This renewal invoice has been cancelled. Contact the club if you need a replacement.</p>;
      const credit=Math.min(data?.availableCredit||0,invoice.amountDue);
      return <div key={period.id} className="space-y-3 rounded-xl border p-4">
        <div className="font-semibold">{invoice.invoiceNumber} · {period.financialYearStart.slice(0,4)}/{period.financialYearEnd.slice(2,4)}</div>
        <p className="text-sm">Outstanding: <strong>${invoice.amountDue.toFixed(2)}</strong> · Prepaid credit: ${(data?.availableCredit||0).toFixed(2)} · Remaining if you use credit: ${(invoice.amountDue-credit).toFixed(2)}</p>
        {invoice.status==='AUTHORISED' && invoice.amountDue>0 && <>
          <div className="flex flex-wrap gap-2">
            {credit>0 && capabilities.xero.postingAvailable && <button disabled={busy||processing.includes(period.id)} onClick={()=>void pay(invoice.invoiceId,'credit_only')} className="rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-50">Use ${credit.toFixed(2)} of my Xero credit</button>}
            {capabilities.stripe.paymentsAvailable && capabilities.xero.postingAvailable && <><button disabled={busy||processing.includes(period.id)} onClick={()=>void pay(invoice.invoiceId,'checkout')} className="rounded-lg bg-blue-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">Choose payment method</button><button disabled={busy||processing.includes(period.id)} onClick={()=>void pay(invoice.invoiceId,'saved_card')} className="rounded-lg border px-3 py-2 text-sm disabled:opacity-50">Pay with saved card</button></>}
            {preference?.authorityStatus==='ready' && capabilities.stripe.paymentsAvailable && capabilities.xero.postingAvailable && <button disabled={busy||processing.includes(period.id)} onClick={()=>void paySavedMembership(period.id,invoice.amountDue)} className="rounded-lg border px-3 py-2 text-sm disabled:opacity-50">Pay ${invoice.amountDue.toFixed(2)} using {preference.paymentMethodDisplay||'saved membership payment method'}</button>}
            {capabilities.billingActionsEnabled === true && invoice.url && <a href={invoice.url} target="_blank" rel="noopener noreferrer" className="rounded-lg border px-3 py-2 text-sm">View invoice / other payment methods</a>}
          </div>
          {invoice.amountPaid===0 && invoice.amountCredited===0 && capabilities.xero.postingAvailable && <div className="flex flex-wrap items-center gap-2 text-sm"><label>Optional scholarship donation $ <input aria-label="Scholarship donation for this invoice" type="number" min="0" step="0.01" value={donation} onChange={e=>setDonation(e.target.value)} className="w-24 rounded border px-2 py-1" placeholder={String(period.scholarshipContributionAmount||0)} /></label><button disabled={busy||donation===''} className="rounded border px-3 py-1 disabled:opacity-50" onClick={()=>void saveDonation(invoice.invoiceId)}>Update donation</button></div>}
        </>}
        {invoice.status==='PAID' && invoice.amountDue===0 && <p className="text-sm font-semibold text-green-800">Paid — thank you.</p>}
      </div>;
    })}
  </section>;
}
