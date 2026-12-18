import { useState } from 'react';

export type XeroInvoiceContact = { contactId: string; name: string; email?: string };

export function XeroInvoiceContactPicker({ request, contact, onSelect, disabled }: {
  request: <T>(action: string, body: Record<string, unknown>) => Promise<T>;
  contact?: XeroInvoiceContact;
  onSelect: (contact?: XeroInvoiceContact) => void;
  disabled: boolean;
}) {
  const [search, setSearch] = useState('');
  const [contacts, setContacts] = useState<XeroInvoiceContact[]>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const field = 'w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-600 dark:bg-slate-900';
  const searchContacts = async () => {
    const term = search.trim();
    if (term.length < 2 || disabled || loading) return;
    setLoading(true);
    setError('');
    try {
      const result = await request<{ contacts: XeroInvoiceContact[] }>('search-contacts', { search: term });
      setContacts(result.contacts.filter(item => item.name.trim().toLowerCase() !== 'bfc visitor flights'));
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not search Xero contacts.');
    } finally {
      setLoading(false);
    }
  };

  return <div className="space-y-2">
    <label className="block space-y-1">
      <span className="font-medium">Find Xero contact</span>
      <input className={field} value={search} maxLength={100} placeholder="Name or email" disabled={disabled || loading}
        onChange={event => {
          setSearch(event.target.value);
          setContacts(undefined);
          setError('');
          if (contact) onSelect(undefined);
        }}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void searchContacts(); } }} />
    </label>
    <button type="button" className="inline-flex min-h-10 items-center rounded-lg border border-slate-300 px-3 py-2 font-semibold focus-visible:ring-2 focus-visible:ring-blue-600 disabled:opacity-50 dark:border-slate-600"
      disabled={disabled || loading || search.trim().length < 2} onClick={() => void searchContacts()}>
      {loading ? 'Searching Xero…' : 'Search Xero'}
    </button>
    {error && <p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
    {!loading && contacts?.length === 0 && <p role="status">No active contacts matched.</p>}
    {contacts && contacts.length > 0 && <label className="block space-y-1">
      <span className="font-medium">Invoice to</span>
      <select className={field} value={contact?.contactId || ''} disabled={disabled || loading}
        onChange={event => onSelect(contacts.find(item => item.contactId === event.target.value))}>
        <option value="">Choose the Xero contact</option>
        {contacts.map(item => <option key={item.contactId} value={item.contactId}>
          {item.name}{item.email ? ` · ${item.email}` : ''}
        </option>)}
      </select>
    </label>}
  </div>;
}
