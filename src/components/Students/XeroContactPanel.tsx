import { PhoneLink } from '../common/PhoneNumber';
import React, { useEffect, useRef, useState } from 'react';
import { Loader2, RefreshCw, Search } from 'lucide-react';
import { Student } from '../../types';
import { useFinancialProviders } from '../../context/financialProviderState';
import { supabase } from '../../lib/supabase';
import { clearXeroReadCache } from '../../lib/xeroReadCache';
import { getSupabaseFunctionErrorMessage } from '../../lib/supabaseFunctionErrors';

type Contact = { contactId: string; name: string; email: string };
export function XeroContactPanel({ student, canManage, onChanged }: { student: Student; canManage: boolean; onChanged: () => unknown }) {
  const { capabilities, loading, error: providerError } = useFinancialProviders();
  const [search, setSearch] = useState(student.email || student.name);
  const [matches, setMatches] = useState<Contact[]>([]);
  const [confirmSync, setConfirmSync] = useState(false);
  const [selection, setSelection] = useState<Contact | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [searched, setSearched] = useState(false);
  const [linked, setLinked] = useState<Contact | null>(null);
  const generation = useRef(0);
  const inFlight = useRef(false);
  useEffect(() => {
    generation.current++; inFlight.current = false;
    setSearch(student.email || student.name); setMatches([]); setSelection(null);
    setConfirmSync(false); setBusy(''); setError(''); setMessage(''); setSearched(false); setLinked(null);
    return () => { generation.current++; };
  }, [student.id]);
  const available = !loading && !providerError && capabilities.xero.accountingAvailable;
  const canWrite = available && canManage;
  const contactId = linked?.contactId || student.xeroContactId;
  const contactName = linked?.name || student.xeroContactName || student.name;
  const contactEmail = linked?.email ?? student.xeroContactEmail;

  async function run(action: string, body: Record<string, unknown>, completed: (data: any) => Promise<void> | void) {
    if (!canManage || !available || inFlight.current) return;
    inFlight.current = true;
    const current = generation.current;
    setBusy(action); setError(''); setMessage('');
    try {
      const { data, error: failure } = await supabase.functions.invoke('xero-sync', { body: { action, ...body } });
      if (failure) throw new Error(await getSupabaseFunctionErrorMessage(failure, 'Unable to complete the Xero contact request.'));
      if (data?.error) throw new Error(data.error);
      if (!data) throw new Error('Xero returned no contact information. Please retry.');
      if (current === generation.current) await completed(data);
    } catch (failure) {
      if (current === generation.current) setError(failure instanceof Error ? failure.message : 'Unable to complete the Xero contact request.');
    } finally {
      if (current === generation.current) { setBusy(''); inFlight.current = false; }
    }
  }
  function find(byEmail = false) {
    if (byEmail ? !student.email : search.trim().length < 2) return;
    setMatches([]); setSelection(null); setSearched(false);
    void run('search-contacts', byEmail ? { email: student.email } : { search: search.trim() }, data => {
      if (!Array.isArray(data.contacts)) throw new Error('Xero returned an incomplete search result. Please retry.');
      setMatches(data.contacts); setSearched(true);
    });
  }
  function link(id: string, refresh = false) {
    void run('link-contact', { userId: student.id, contactId: id }, async data => {
      if (!data.linked || data.contactId !== id) throw new Error('Xero did not confirm the contact link. Please refresh and retry.');
      clearXeroReadCache();
      setLinked({ contactId: data.contactId, name: data.contactName, email: data.contactEmail });
      setMatches([]); setSelection(null); setSearched(false);
      setMessage(refresh ? 'Linked contact details refreshed from Xero.' : 'Contact linked. Invoices and credits will now use this contact.');
      await onChanged();
    });
  }
  function sync() {
    if (!canWrite) return;
    void run('manage-member-contact', { userId: student.id, expectedContactId: contactId || null, confirm: true }, async data => {
      if (data.needsReview) { setMatches(data.contacts || []); setSearched(true); setConfirmSync(false); setError(data.reason); return; }
      if (!data.linked || !data.contactId) throw new Error('Xero did not confirm the saved contact.');
      clearXeroReadCache();
      setLinked({contactId:data.contactId,name:data.contactName,email:data.contactEmail});
      setConfirmSync(false); setMatches([]); setSearched(false);
      await onChanged(); setMessage(data.created ? 'Xero contact created and linked.' : 'Xero contact updated from the saved member details.');
    });
  }
  if (!canManage) return null;
  const disabled = !!busy || !available;
  const button = 'min-h-10 rounded-lg border border-sky-200 bg-white px-3 py-2 text-sm font-medium text-sky-900 hover:bg-sky-100 disabled:opacity-50';
  return <div className="space-y-3 rounded-xl border border-sky-200 bg-sky-50 p-4" aria-label="Xero contact settings">
    <div><p className="text-sm font-semibold text-sky-950">{contactId ? 'Linked to Xero' : 'No Xero contact linked'}</p>
      {contactId && <p className="mt-1 break-words text-sm text-sky-900">{contactName}{contactEmail ? ` · ${contactEmail}` : ''}</p>}
      <p className="mt-1 text-xs text-sky-800">Link an existing contact to display this member’s invoices and credits. Linking saves immediately and does not create an invoice or take payment.</p>
    </div>
    {loading ? <p role="status">Checking Xero connection…</p> : !available ? <p role="alert">{providerError || 'Connect Xero in Settings → Integrations to manage contacts.'}</p> : null}
    <label className="block text-sm font-medium text-sky-950">Search Xero by name or email
      <input value={search} onChange={event => { setSearch(event.target.value); setMatches([]); setSelection(null); setSearched(false); }} disabled={disabled} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); find(); } }} className="mt-1 block w-full rounded-lg border border-sky-200 bg-white px-3 py-2 text-gray-900" />
    </label>
    <div className="flex flex-wrap gap-2">
      <button type="button" className={button} disabled={disabled || search.trim().length < 2} onClick={() => find()}><Search className="mr-1 inline h-4 w-4" />Search contacts</button>
      <button type="button" className={button} disabled={disabled || !student.email} onClick={() => find(true)}>Find by saved email</button>
      {contactId && <button type="button" className={button} disabled={disabled} onClick={() => link(contactId, true)}><RefreshCw className="mr-1 inline h-4 w-4" />Refresh linked contact</button>}
      {canWrite && <button type="button" className={button} disabled={disabled} onClick={() => { setSelection(null); setConfirmSync(true); }}>{contactId ? 'Update contact in Xero' : 'Create contact in Xero'}</button>}
    </div>
    <p className="text-xs text-sky-800">Contact changes use saved profile details. Save any changes in Edit Info first. Billing and payment settings are unchanged.</p>
    {confirmSync && <div role="alertdialog" aria-label="Confirm Xero contact update" className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
      <p>{contactId ? `Update ${contactName} in Xero` : 'Create a Xero contact'} using the saved name, email, mobile and street address for {student.name}?</p>
      <p className="break-words">{student.name} · {student.email}<br /><PhoneLink value={student.mobilePhone || student.phone} fallback="No mobile saved" /><br />{student.address || 'No street address saved'}</p>
      <p>Other Xero contact settings are preserved. This does not create invoices or take payments.</p>
      <button type="button" className={button} disabled={disabled} onClick={sync}>Confirm contact changes</button>{' '}
      <button type="button" className={button} disabled={!!busy} onClick={() => setConfirmSync(false)}>Cancel contact changes</button>
    </div>}
    {busy && <p role="status" className="text-sm"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" />Working…</p>}
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {message && <p role="status" className="text-sm text-green-800">{message}</p>}
    {searched && !matches.length && <p className="text-sm text-sky-900">No active contacts found. Try the member’s name or another email address.</p>}
    {matches.map(match => <div key={match.contactId} className="rounded-lg border border-sky-200 bg-white p-3">
      <p className="text-sm font-semibold">{match.name || 'Unnamed contact'}</p><p className="break-words text-xs text-gray-600">{match.email || 'No email recorded'}</p>
      <button type="button" className={`${button} mt-2`} disabled={disabled || match.contactId === contactId} onClick={() => setSelection(match)}>{match.contactId === contactId ? 'Currently linked' : 'Link this contact'}</button>
    </div>)}
    {selection && <div role="alertdialog" aria-label="Confirm Xero contact link" className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
      <p>Link {student.name} to <strong>{selection.name}</strong> ({selection.email || 'no email'})? {contactId ? 'This replaces the current link. ' : ''}This member will be able to see that contact’s invoices and credits. Neither email address will be changed.</p>
      <button type="button" className={button} disabled={disabled} onClick={() => link(selection.contactId)}>Confirm link</button>{' '}
      <button type="button" className={button} disabled={!!busy} onClick={() => setSelection(null)}>Cancel link</button>
    </div>}
  </div>;
}
