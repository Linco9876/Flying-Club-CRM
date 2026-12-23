import { customerCreditsByContact, openMemberCreditPage, outstandingSalesInvoiceTotal } from './memberBalanceAmounts.ts';
import { validFlightUuid } from './manualFlightInvoiceQuote.ts';
import { readXeroPages } from './xeroPagedRead.ts';

export interface BalanceSnapshot {
  tenant_id: string;
  contact_id: string;
  checked_at: string;
  overpayment_cents: number;
  prepayment_cents: number;
  credit_note_cents: number;
  outstanding_cents: number;
}

type Read = (path: string) => Promise<any>;
const documentIds = {
  Overpayments: 'OverpaymentID', Prepayments: 'PrepaymentID', CreditNotes: 'CreditNoteID', Invoices: 'InvoiceID',
};
type Collection = keyof typeof documentIds;
const creditEvents = { OVERPAYMENT: 'Overpayments', PREPAYMENT: 'Prepayments', CREDITNOTE: 'CreditNotes' } as const;
const cents = (value: number) => Math.round(value * 100);

export const savedPrepaidCents = (row: Pick<BalanceSnapshot, 'overpayment_cents' | 'prepayment_cents'>) =>
  row.overpayment_cents + row.prepayment_cents;

export function presentSnapshot(row: BalanceSnapshot) {
  const prepaid = savedPrepaidCents(row);
  const total = prepaid + row.credit_note_cents;
  return {
    checkedAt: row.checked_at,
    availableCredit: prepaid / 100,
    overpaymentCredit: row.overpayment_cents / 100,
    prepaymentCredit: row.prepayment_cents / 100,
    creditNoteCredit: row.credit_note_cents / 100,
    totalCredit: total / 100,
    outstandingInvoiceTotal: row.outstanding_cents / 100,
    netBalance: (total - row.outstanding_cents) / 100,
    eligibleForPrepaid: prepaid > 0,
  };
}

export async function savedBalance(db: any, tenantId: string, contactId: string): Promise<BalanceSnapshot | null> {
  const { data, error } = await db.from('xero_balance_snapshots').select('*')
    .eq('tenant_id', tenantId).eq('contact_id', contactId).maybeSingle();
  if (error) throw error;
  return data;
}

export async function saveBalances(db: any, rows: BalanceSnapshot[]) {
  if (!rows.length) return;
  const { error } = await db.from('xero_balance_snapshots').upsert(rows, { onConflict: 'tenant_id,contact_id' });
  if (error) throw error;
}

export async function linkedMembers(db: any, tenantId: string) {
  return await readXeroPages<any>(async page => {
    const { data, error } = await db.from('users').select('id,xero_contact_id').eq('xero_tenant_id', tenantId)
      .not('xero_contact_id', 'is', null).order('id').range((page - 1) * 500, page * 500 - 1);
    if (error || !data) throw error ?? new Error('Could not read linked pilots.');
    return data;
  }, 500);
}

export async function listSavedBalances(db: any, tenantId: string) {
  const [members, snapshots] = await Promise.all([
    linkedMembers(db, tenantId),
    readXeroPages<BalanceSnapshot>(async page => {
      const { data, error } = await db.from('xero_balance_snapshots').select('*').eq('tenant_id', tenantId)
        .order('contact_id').range((page - 1) * 500, page * 500 - 1);
      if (error || !data) throw error ?? new Error('Could not read saved balances.');
      return data;
    }, 500),
  ]);
  const byId = new Map(snapshots.map(row => [row.contact_id, row]));
  return members.map(member => {
    const row = byId.get(member.xero_contact_id);
    return { userId: member.id, linked: true, ...(row && presentSnapshot(row)) };
  });
}

// Aggregate only complete sets of open documents. Never publish a partial page as a zero.
export async function readOpenBalances(read: Read, tenantId: string, contacts: Set<string>, checkedAt: string, sweep = false) {
  if (!contacts.size) return [];
  if (![...contacts].every(validFlightUuid)) throw new Error('Invalid balance contact.');
  async function collect(collection: Collection) {
    const seen = new Set<string>();
    const rows: any[] = [];
    const size = sweep ? 500 : 100;
    let count: number | undefined;
    for (let page = 1; page <= 100; page++) {
      const response = await read(openMemberCreditPage(collection, page, size, sweep ? undefined : contacts));
      const batch = response?.[collection];
      const paging = response?.pagination;
      if (!Array.isArray(batch) || response?.HasErrors || (count != null && !paging) || (paging && (paging.page !== page ||
          !Number.isSafeInteger(paging.itemCount) || (count != null && count !== paging.itemCount)))) {
        throw new Error('Incomplete Xero balance page.');
      }
      count = paging?.itemCount;
      for (const item of batch) {
        const id = item?.[documentIds[collection]];
        const contact = item?.Contact?.ContactID;
        if (!validFlightUuid(id) || seen.has(id) || !validFlightUuid(contact) || !item.Type ||
            item.Status !== 'AUTHORISED' || item.HasValidationErrors || (!sweep && !contacts.has(contact))) {
          throw new Error('Unexpected Xero balance document.');
        }
        seen.add(id);
        if (contacts.has(contact)) rows.push(item);
      }
      if (count != null) {
        if (seen.size === count && !(paging.pageCount > page)) return rows;
        if (seen.size > count || !batch.length || page >= paging.pageCount) throw new Error('Incomplete Xero balance list.');
      } else if (batch.length < size) {
        if (size > 100 && batch.length === 100) throw new Error('Xero did not confirm the page size.');
        return rows;
      }
    }
    throw new Error('Could not verify all Xero balance pages.');
  }

  const over = customerCreditsByContact(await collect('Overpayments'), contacts);
  const pre = customerCreditsByContact(await collect('Prepayments'), contacts);
  const notes = customerCreditsByContact(await collect('CreditNotes'), contacts);
  const invoices = new Map<string, any[]>();
  for (const item of await collect('Invoices')) {
    if (item.Type !== 'ACCREC') continue;
    const id = item.Contact.ContactID;
    const list = invoices.get(id) ?? [];
    list.push({ status: item.Status, amountDue: item.AmountDue, currency: item.CurrencyCode });
    invoices.set(id, list);
  }
  const rows: BalanceSnapshot[] = [];
  for (const id of contacts) {
    if ([over, pre, notes].some(map => map.get(id) === null)) continue;
    try {
      rows.push({
        tenant_id: tenantId, contact_id: id, checked_at: checkedAt,
        overpayment_cents: cents(over.get(id) ?? 0), prepayment_cents: cents(pre.get(id) ?? 0),
        credit_note_cents: cents(notes.get(id) ?? 0),
        outstanding_cents: cents(outstandingSalesInvoiceTotal(invoices.get(id) ?? [])),
      });
    } catch {
      // Keep this contact's previous snapshot if a currency or amount cannot be verified.
    }
  }
  return rows;
}

export async function queueBalanceChecks(db: any, tenantId: string, contacts: string[]) {
  const requested_at = new Date().toISOString();
  const rows = [...new Set(contacts.filter(validFlightUuid))].map(contact_id => ({ tenant_id: tenantId, contact_id, requested_at }));
  if (!rows.length) return;
  const { error } = await db.from('xero_balance_requests').upsert(rows, { onConflict: 'tenant_id,contact_id' });
  if (error) throw error;
}

export async function syncSavedBalances(db: any, tenantId: string, sweep: boolean, read: Read) {
  const { data: events, error } = await db.from('xero_webhook_events').select('id,event_type,payload')
    .eq('tenant_id', tenantId).eq('signature_valid', true).eq('status', 'pending')
    .in('event_type', Object.keys(creditEvents)).order('received_at').limit(sweep ? 500 : 6);
  if (error) throw error;
  const requests = await db.from('xero_balance_requests').select('contact_id,requested_at').eq('tenant_id', tenantId)
    .order('requested_at').limit(sweep ? 500 : 6);
  if (requests.error) throw requests.error;
  const checkedAt = new Date().toISOString();
  const linked = new Set<string>((await linkedMembers(db, tenantId)).map(m => m.xero_contact_id).filter(validFlightUuid));
  const targets = new Set<string>();
  for (const row of requests.data) {
    if (linked.has(row.contact_id)) targets.add(row.contact_id);
  }
  const resolved = new Map<string, string>();
  const contactByEvent = new Map<string, string>();
  for (const event of events) {
    if (sweep) break;
    let contact = event.payload?.contactId;
    if (!validFlightUuid(contact)) {
      const collection = creditEvents[event.event_type as keyof typeof creditEvents];
      const id = event.payload?.resourceId;
      if (!collection || !validFlightUuid(id)) throw new Error('Incomplete Xero credit event.');
      const path = collection + '/' + id;
      if (!resolved.has(path)) {
        try {
          const item = (await read(path))?.[collection]?.[0];
          if (item?.[documentIds[collection]] !== id || !validFlightUuid(item.Contact?.ContactID)) {
            throw new Error('Unconfirmed Xero credit contact.');
          }
          resolved.set(path, item.Contact.ContactID);
        } catch (error) {
          // A removed credit may no longer have a readable contact. Reconcile all linked accounts.
          if ((error as { status?: number }).status !== 404) throw error;
          sweep = true;
          break;
        }
      }
      contact = resolved.get(path);
    }
    if (linked.has(contact)) {
      contactByEvent.set(event.id, contact);
      targets.add(contact);
    }
  }
  const requested = sweep ? linked : targets;
  const rows = await readOpenBalances(read, tenantId, requested, checkedAt, sweep);
  await saveBalances(db, rows);
  const skipped = new Set(requested);
  for (const row of rows) skipped.delete(row.contact_id);
  // Do not acknowledge incomplete credit records as successfully refreshed.
  // The next full check can repair these without retrying a bad currency every four minutes.
  if (skipped.size) console.warn('Could not confirm Xero balances for %d linked contacts', skipped.size);
  const requestedIds = requests.data.map((row: any) => row.contact_id);
  for (let i = 0; i < requestedIds.length; i += 75) {
    const cleared = await db.from('xero_balance_requests').delete().eq('tenant_id', tenantId)
      .in('contact_id', requestedIds.slice(i, i + 75)).lte('requested_at', checkedAt);
    if (cleared.error) throw cleared.error;
  }
  const review: string[] = [];
  const processed: string[] = [];
  for (const event of events) {
    const contact = contactByEvent.get(event.id) ?? event.payload?.contactId;
    // Full sweeps do not resolve individual resource IDs. Leave unknown receipts for a targeted pass.
    if (skipped.size && sweep && !contact) continue;
    (skipped.has(contact) ? review : processed).push(event.id);
  }
  for (const ids of [processed, review]) {
    for (let i = 0; i < ids.length; i += 75) {
      const result = await db.from('xero_webhook_events').update({
        status: ids === review ? 'needs_review' : 'processed', processed_at: new Date().toISOString(),
        last_error: ids === review ? 'Could not confirm this contact’s AUD balance.' : null,
      }).eq('tenant_id', tenantId).eq('status', 'pending').in('id', ids.slice(i, i + 75));
      if (result.error) throw result.error;
    }
  }
  const state = await db.from('xero_balance_sync_state').update({ retry_after: null, ...(sweep && { last_sweep: checkedAt }) })
    .eq('tenant_id', tenantId);
  if (state.error) throw state.error;
  return { sweep, refreshed: rows.length, skipped: skipped.size, processed: processed.length };
}
