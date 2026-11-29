import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { supabase } from '../../lib/supabase';
import { useFinancialProviders, requestFinancialProviderRefresh } from '../../context/financialProviderState';
export function FlightBillingControls({canEdit}:{canEdit:boolean}) {
 const {capabilities,loading,error}=useFinancialProviders(); const [busy,setBusy]=useState(false);
 const enabled=capabilities.flightInvoicingEnabled===true;
 const change=async()=>{
  if(!window.confirm(enabled?'Pause automatic flight invoicing and prepaid allocation? Existing invoices, payment history and membership application invoicing will remain unchanged.':'Enable invoices for newly logged flights and verified prepaid allocation? Membership application invoicing remains separately controlled. Stripe and automatic renewals stay off.'))return;
  setBusy(true);
  try {const {error}=await supabase.rpc('set_flight_billing_enabled',{p_enabled:!enabled});if(error)throw error;requestFinancialProviderRefresh();toast.success(enabled?'Flight billing paused':'Flight invoicing and verified prepaid allocation enabled');}
  catch(error){toast.error(error instanceof Error?error.message:'Could not change flight billing');}finally{setBusy(false);}
 };
 return <section className="rounded-xl border border-blue-200 bg-white p-5 shadow-sm">
  <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="text-lg font-semibold">Automatic flight invoices</h3><span className="rounded-full bg-blue-50 px-3 py-1 text-sm">{loading?'Checking…':error?'Status unavailable':enabled?'Enabled':'Paused'}</span></div>
  <p className="mt-2 text-sm text-gray-600">Newly logged flights create an authorised Xero invoice. Verified prepaid credit is applied only when selected. Insufficient credit means the whole flight uses PAYG, unless an offline top-up has been declared.</p>
  <p className="mt-2 text-sm text-gray-600">Cash, Tyro and other declared top-ups remain unverified until Xero confirms credit. Pending top-ups are checked every six hours. Split charges require admin approval. Exceptions appear in the Xero jobs list.</p>
  <p className="mt-2 text-sm font-medium">Membership application invoicing is controlled separately. Stripe and automatic renewals stay off. Historical flights are excluded.</p>
  {canEdit && <button type="button" disabled={loading||Boolean(error)||busy} onClick={()=>void change()} className="mt-4 rounded-lg border border-blue-200 px-4 py-2 text-sm font-semibold text-blue-800 disabled:opacity-50">{busy?'Saving…':enabled?'Pause flight invoicing':'Enable flight invoicing'}</button>}
 </section>;
}
