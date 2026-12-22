import { FlightInvoiceCorrectionSummary } from './FlightInvoiceCorrectionSummary';
import { XeroCreditHistory } from './XeroCreditHistory';
import { clearXeroReadCache } from '../../lib/xeroReadCache';
import React, { useEffect, useRef, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useFinancialProviders } from '../../context/financialProviderState';
import { supabase } from '../../lib/supabase';
import { fetchUserXeroInvoices, openXeroInvoicePdf, XeroPortalInvoicesResponse } from '../../lib/xeroMemberBalance';
import { getSupabaseFunctionErrorMessage } from '../../lib/supabaseFunctionErrors';
import { FinancialProviderStatus } from './FinancialProviderStatus';
import { SearchableSelect } from '../common/SearchableSelect';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';

const money = (value?: number, currency = 'AUD') => new Intl.NumberFormat('en-AU', { style: 'currency', currency }).format(value || 0);
const invoiceDate = (value?: string) => {
  const date = value?.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
  return date ? new Date(date + 'T12:00:00').toLocaleDateString('en-AU') : value || '—';
};
const invoke = async (name: string, body: Record<string, unknown>) => {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'Unable to read Xero'));
  if (data?.error) throw new Error(data.error);
  return data;
};

export function ReadOnlyBillingView({ canManage, showInvoices, memberId, embedded = false }: { canManage: boolean; showInvoices: boolean; memberId?: string; embedded?: boolean }) {
  const { user } = useAuth();
  const { capabilities, loading: providerLoading, error: providerError, refresh: refreshProviders } = useFinancialProviders();
  const isAdmin = (user?.roles?.length ? user.roles : [user?.role]).includes('admin');
  const allowContactManagement = canManage && !memberId;
  const [showInactive, setShowInactive] = useState(false);
  const [openingPdf, setOpeningPdf] = useState<string | null>(null);
  const [members, setMembers] = useState<Array<{ id: string; name: string; email: string }>>([]);
  const [selected, setSelected] = useState(canManage ? '' : user?.id || '');
  const [data, setData] = useState<XeroPortalInvoicesResponse | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [revision, setRevision] = useState(0);
  const forceNextRead = useRef(false);
  const [retryAt, setRetryAt] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [matches, setMatches] = useState<Array<{ contactId: string; name: string; email: string }>>([]);
  const [busy, setBusy] = useState(false);
  const [linking, setLinking] = useState<(typeof matches)[number] | null>(null);
  useEffect(() => {
    let active = true;
    if (allowContactManagement) void (async () => {
      const result: typeof members = [];
      for (let from = 0; ; from += 500) {
        const page = await supabase.from('users').select('id,name,email').eq('is_active', true).order('name').order('id').range(from, from + 499);
        if (page.error) throw page.error;
        result.push(...(page.data || []));
        if ((page.data?.length || 0) < 500) break;
      }
      if (active) setMembers(result);
    })().catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [allowContactManagement]);
  const userId = memberId || (canManage ? selected : user?.id);
  useEffect(() => {
    let active = true;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    setData(null); setError(''); setMatches([]); setLinking(null); setRetryAt(null); setLoading(false);
    if (providerLoading || providerError || !capabilities.xero.accountingAvailable || !userId || !showInvoices) return;
    setLoading(true);
    const forceRefresh = forceNextRead.current; forceNextRead.current = false;
    void fetchUserXeroInvoices(userId, {forceRefresh}).then(result => {
      if (active) setData(result);
    }).catch(e => { if (active) {
      setError(e.message);
      const seconds = /(?:about |in )(\d+) seconds/.exec(e.message)?.[1];
      if (seconds) { const delay=(Number(seconds)+1)*1000; setRetryAt(Date.now()+delay); retryTimer=setTimeout(()=>{if(active)setRevision(n=>n+1);},delay); }
    } }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; if(retryTimer)clearTimeout(retryTimer); };
  }, [userId, providerLoading, providerError, capabilities.xero.accountingAvailable, revision, showInvoices]);
  const searchContacts = async () => {
    setBusy(true); setMatches([]);
    try { const result = await invoke('xero-sync', { action: 'search-contacts', search }); setMatches(result.contacts || []); if (!result.contacts?.length) toast('No active contacts found'); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  };
  const link = async () => {
    if (!linking) return;
    setBusy(true);
    try { await invoke('xero-sync', { action: 'link-contact', userId, contactId: linking.contactId }); clearXeroReadCache(); setRevision(n => n + 1); setLinking(null); toast.success('Existing Xero contact linked'); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  };
  const visibleInvoices = (data?.invoices || []).filter(invoice =>
    (isAdmin && showInactive) || !['VOIDED', 'DELETED'].includes(invoice.status.toUpperCase()));
  const openPdf = async (invoiceId: string) => {
    setOpeningPdf(invoiceId);
    try { await openXeroInvoicePdf(invoiceId, userId, isAdmin); }
    catch (e: any) { toast.error(e.message || 'Unable to open invoice PDF'); }
    finally { setOpeningPdf(null); }
  };
  if (!isAdmin && (!showInvoices || providerError || (!providerLoading && !capabilities.xero.accountingAvailable))) return null;
  const showInvoiceData = data?.connected === true && data.linked;
  return <div className="space-y-5 p-3 sm:p-6">
    {!embedded && <><div><h1 className="text-xl font-semibold">Invoices & credits</h1><p className="mt-1 text-sm text-gray-600">{!isAdmin ? 'View your invoices and available credit.' : capabilities.billingActionsEnabled ? 'View existing Xero invoices and credits. Payment actions are managed separately in the financial dashboard.' : 'This section shows existing invoices and what credit is available.'}</p></div>
    <FinancialProviderStatus showRefresh /></>}
    {providerLoading ? <p role="status">Loading billing information…</p> : providerError ? <div role="alert">Unable to load billing information. <button type="button" className="underline" onClick={() => void refreshProviders()}>Try again</button></div> : !capabilities.xero.accountingAvailable ? <p className="rounded-lg bg-sky-50 p-4 text-sm text-sky-900">Connect Xero in Settings → Integrations to view existing accounts. Connecting keeps billing disabled.</p> : !showInvoices ? <p>Invoice viewing is not enabled for your account.</p> : <>
      {allowContactManagement && <div className="max-w-md space-y-1">
        <label htmlFor="billing-member" className="block text-sm font-semibold">Find a member</label>
        <SearchableSelect id="billing-member" aria-label="Find a member" value={selected} disabled={busy}
          onChange={event => { setSelected(event.target.value); setSearch(''); }}
          className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900">
          <option value="">Choose a member</option>
          {members.map(member => <option key={member.id} value={member.id} data-search-terms={member.email}>{member.name} — {member.email}</option>)}
        </SearchableSelect>
      </div>}
      {isAdmin && error && <p role="alert" className="rounded bg-red-50 p-3 text-red-800">{error}</p>}
      {(isAdmin || showInvoiceData || loading) && <button type="button" disabled={loading || busy || !userId || retryAt !== null} onClick={() => { forceNextRead.current = true; clearXeroReadCache(); setRevision(n => n + 1); }} className="rounded-lg border px-3 py-2 text-sm disabled:opacity-50">{loading ? 'Loading…' : retryAt ? `Retrying automatically at ${new Date(retryAt).toLocaleTimeString('en-AU')}` : 'Refresh invoices and credits'}</button>}
      {!isAdmin && !showInvoiceData && !loading && !memberId && <Link className="inline-block text-sm font-semibold text-blue-700 underline dark:text-blue-300" to="/">Back to Home</Link>}
      {data && (isAdmin || showInvoiceData) && <>
        {data.checkedAt && <p className="text-xs text-gray-500">Last checked {new Date(data.checkedAt).toLocaleString('en-AU')}. Recent results may be reused for up to one minute.</p>}
        <p className="text-sm">{isAdmin ? (data.connected === false ? 'Xero is currently disconnected.' : data.linked ? `Linked Xero account: ${data.name || 'Linked member account'}` : 'This member is not linked to a Xero contact yet.') : (data.name || 'Your account')}</p>
        {data.connected !== false && data.linked && <><div className="grid gap-3 sm:grid-cols-3">{[['Prepaid credit', money(data.availableCredit)], ...(data.creditNoteCredit ? [['Credit notes', money(data.creditNoteCredit)]] : []), ['Outstanding invoices', money(data.outstandingInvoiceTotal)], ['Credit less outstanding invoices', money(data.netBalance)]].map(([label, value]) => <div key={label} className="rounded-xl border p-4"><p className="text-sm text-gray-600">{label}</p><p className="mt-1 text-xl font-semibold">{value}</p></div>)}</div>
        <p className="text-xs text-gray-500">Prepaid credit includes Xero overpayments and prepayments. Credit notes are shown separately. The net figure subtracts authorised unpaid invoices from both. No credit is allocated here.</p>
        {data.userId === userId && data.creditHistory && <XeroCreditHistory key={userId} entries={data.creditHistory} />}
        {isAdmin && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showInactive} onChange={e => setShowInactive(e.target.checked)} />Show voided/deleted invoices</label>}
        <div className="overflow-x-auto rounded-xl border"><table className="w-full text-left text-sm whitespace-nowrap"><thead className="bg-gray-50"><tr>{['Invoice', 'Date', 'Due', 'Status', 'Total', 'Outstanding'].map(label => <th key={label} className="p-3">{label}</th>)}</tr></thead><tbody>{visibleInvoices.map(invoice => <tr key={invoice.invoiceId} className="border-t"><td className="p-3"><button type="button" title="Open invoice PDF in a new tab" aria-label={`Open invoice ${invoice.invoiceNumber} PDF in a new tab`} disabled={openingPdf !== null} onClick={() => void openPdf(invoice.invoiceId)} className="font-medium text-blue-700 underline underline-offset-2 hover:text-blue-900 disabled:opacity-50">{invoice.invoiceNumber} <span className="text-xs">{openingPdf === invoice.invoiceId ? 'Loading…' : 'PDF ↗'}</span></button><div className="text-xs text-gray-500">{invoice.reference}</div><FlightInvoiceCorrectionSummary invoice={invoice} /></td><td className="p-3">{invoiceDate(invoice.date)}</td><td className="p-3">{invoiceDate(invoice.dueDate)}</td><td className="p-3">{invoice.status}</td><td className="p-3">{money(invoice.total, invoice.currency)}{invoice.flightCorrection && <div className="text-xs text-gray-500 dark:text-gray-400">Original total</div>}</td><td className="p-3">{money(invoice.amountDue, invoice.currency)}</td></tr>)}</tbody></table>{!visibleInvoices.length && <p className="p-4 text-sm">No invoices found.</p>}</div></>}
      </>}
      {allowContactManagement && userId && <section className="rounded-xl border p-4"><h2 className="font-semibold">Link an existing Xero contact</h2><p className="mt-1 text-sm text-gray-600">Search by name or email, then check the contact before linking. This does not create or update anything in Xero.</p><div className="mt-3 flex gap-2"><input aria-label="Xero contact name or email" className="min-w-0 flex-1 rounded border p-2" placeholder="Contact name or email" value={search} onChange={e => setSearch(e.target.value)} disabled={busy} /><button type="button" className="rounded border px-3 py-2 disabled:opacity-50" disabled={busy || search.trim().length < 2} onClick={() => void searchContacts()}>Search</button></div>
        {matches.map(match => <div key={match.contactId} className="mt-3 flex items-center justify-between gap-3 rounded border p-3"><div><p className="font-medium">{match.name}</p><p className="text-sm">{match.email || 'No email recorded'}</p><p className="text-xs text-gray-500">{match.contactId}</p></div><button type="button" disabled={busy} className="rounded border px-3 py-2 text-sm" onClick={() => setLinking(match)}>Choose contact</button></div>)}
        {linking && <div role="alertdialog" aria-label="Confirm Xero contact link" className="mt-3 rounded-lg bg-amber-50 p-4"><p>Link {members.find(m => m.id === userId)?.name} to <strong>{linking.name}</strong> ({linking.email || linking.contactId})? This replaces any previous link and makes this contact’s invoices and credits available to that member.</p><div className="mt-3 flex gap-3"><button type="button" disabled={busy} className="rounded bg-blue-700 px-3 py-2 text-white" onClick={() => void link()}>Confirm link</button><button type="button" disabled={busy} onClick={() => setLinking(null)}>Cancel</button></div></div>}
      </section>}
    </>}
  </div>;
}
