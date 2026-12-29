import React, { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useFinancialProviders } from '../../context/financialProviderState';
import { supabase } from '../../lib/supabase';
import toast from 'react-hot-toast';

export function BillingActionControl({ canEdit }: { canEdit: boolean }) {
  const { user } = useAuth();
  const { capabilities, refresh } = useFinancialProviders();
  const [confirming, setConfirming] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const enabled = capabilities.billingActionsEnabled === true;
  const save = async (value: boolean) => {
    setBusy(true);
    try {
      const { error } = await supabase.rpc('set_billing_actions_enabled', { p_enabled: value, p_confirmation: confirmation });
      if (error) throw error;
      await refresh();
      setConfirming(false); setConfirmation('');
      toast.success(value ? 'Manual billing actions enabled. Automatic billing remains separately controlled.' : 'Billing actions paused');
    } catch (error: any) { toast.error(error.message || 'Could not change billing mode'); }
    finally { setBusy(false); }
  };
  if (!(user?.roles?.length ? user.roles : [user?.role]).includes('admin')) return null;
  return <section className="rounded-xl border border-sky-200 bg-sky-50 p-4 text-sky-950">
    <h3 className="font-semibold">{enabled ? 'Billing actions enabled' : 'Billing actions paused'}</h3>
    <p className="mt-1 text-sm">You can link Xero contacts and review invoices and credit. Membership invoice approval and prepaid credit are controlled separately. {enabled ? 'Manual billing actions are available.' : 'Other manual billing actions are paused.'}</p>
    <p className="mt-2 text-sm">Enabling billing actions requires administrator two-factor authentication. It does not turn on automatic billing or Xero posting.</p>
    {canEdit && !confirming && <button type="button" disabled={busy} className="mt-3 rounded border border-sky-300 bg-white px-3 py-2 text-sm font-medium" onClick={() => enabled ? void save(false) : setConfirming(true)}>{enabled ? 'Pause billing actions' : 'Enable billing actions…'}</button>}
    {canEdit && confirming && <div className="mt-3 space-y-2">
      <label className="block text-sm">Type ENABLE BILLING ACTIONS to allow manual billing and payment actions.
        <input className="mt-1 block w-full max-w-md rounded border p-2" value={confirmation} onChange={e => setConfirmation(e.target.value)} autoComplete="off" />
      </label>
      <button type="button" className="rounded bg-blue-700 px-3 py-2 text-sm text-white disabled:opacity-40" disabled={busy || confirmation !== 'ENABLE BILLING ACTIONS'} onClick={() => void save(true)}>Confirm enable</button>
      <button type="button" className="ml-3 text-sm underline" disabled={busy} onClick={() => { setConfirming(false); setConfirmation(''); }}>Cancel</button>
    </div>}
  </section>;
}
