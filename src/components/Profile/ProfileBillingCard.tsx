import { lastBalanceCheck } from '../../utils/balancePresentation';
import React, { useEffect, useState, useRef } from 'react';
import { useAuth } from '../../context/AuthContext';
import { Link } from 'react-router-dom';
import { useFinancialProviders } from '../../context/financialProviderState';
import { fetchUserXeroBalance, type XeroMemberBalance } from '../../lib/xeroMemberBalance';

export function ProfileBillingCard({ userId, decimals = 2 }: { userId: string; decimals?: number }) {
  const { user } = useAuth();
  const isAdmin = (user?.roles?.length ? user.roles : [user?.role]).includes('admin');
  const { capabilities, loading: providerLoading, error: providerError, refresh } = useFinancialProviders();
  const [data, setData] = useState<XeroMemberBalance | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const lastAttempt = useRef(0);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setData(previous => previous?.userId === userId ? previous : null); setError('');
    if (providerLoading || providerError || !capabilities.xero.accountingAvailable) {
      setLoading(false);
      return () => { active = false; };
    }
    setLoading(true);
    const forceRefresh = attempt !== lastAttempt.current;
    lastAttempt.current = attempt;
    void fetchUserXeroBalance(userId, { forceRefresh }).then(result => {
      if (active) setData(result);
    }).catch(e => { if (active) setError(e.message || 'Please try again.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [userId, providerLoading, providerError, capabilities.xero.accountingAvailable, attempt]);
  const failed = providerError || (error && !data?.checkedAt);
  if (data?.userId && data.userId !== userId) return null;
  if (!isAdmin && (failed || !capabilities.xero.accountingAvailable || !data?.connected || !data.linked)) return null;
  const money = (value?: number) => value == null ? '—' : new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD', minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(value || 0);
  return <section aria-label="Profile billing" className="rounded-xl border border-white/10 bg-black/20 px-4 py-3 text-left backdrop-blur-sm">
    <h2 className="text-xs font-medium uppercase tracking-wide text-slate-300">Invoices &amp; credits</h2>
    {providerLoading || (loading && !data) ? <p role="status" className="mt-2 text-sm">Loading billing…</p> : failed ? <div role="alert" className="mt-2 text-sm">
      <p className="font-semibold">Unable to load billing</p>
      <p className="mt-1 text-xs text-slate-300">{failed}</p>
      <button type="button" onClick={() => { if (providerError) void refresh(); else setAttempt(value => value + 1); }} className="mt-2 min-h-11 font-semibold underline underline-offset-4">Retry billing</button>
    </div> : !capabilities.xero.accountingAvailable || data?.connected === false ? <p className="mt-2 text-sm">Xero is currently disconnected.</p> : data?.linked ? <dl className="mt-2 space-y-2 text-sm">
      <div className="flex flex-wrap justify-between gap-x-3"><dt className="text-slate-300">Prepaid credit</dt><dd className="font-semibold">{money(data.availableCredit)}</dd></div>
      {(data.creditNoteCredit ?? 0) > 0 && <div className="flex flex-wrap justify-between gap-x-3"><dt className="text-slate-300">Credit notes</dt><dd className="font-semibold">{money(data.creditNoteCredit)}</dd></div>}
      <div className="flex flex-wrap justify-between gap-x-3"><dt className="text-slate-300">Outstanding invoices</dt><dd className="font-semibold">{money(data.outstandingInvoiceTotal)}</dd></div>
    </dl> : <p className="mt-2 text-sm">Your account isn’t linked to Xero yet.</p>}
    {data?.linked && <div className="mt-2 flex flex-wrap items-center gap-x-3 text-xs text-slate-300">
      <span>{lastBalanceCheck(data.checkedAt)}</span>
      <button type="button" className="min-h-10 font-semibold text-white underline" disabled={loading}
        onClick={() => setAttempt(value => value + 1)}>{loading ? 'Refreshing…' : 'Refresh balance'}</button>
      {error && <span role="alert">Could not refresh. Showing saved balance.</span>}
    </div>}
    <Link to="/billing" className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-blue-100 underline underline-offset-4 hover:text-white">View invoices &amp; credits</Link>
  </section>;
}
