import { ManualFlightReviewError, validFlightUuid } from './manualFlightInvoiceQuote.ts';
import { readXeroPages } from './xeroPagedRead.ts';

const invoiceFields = 'kind,record_id,invoice_id,invoice_number,service_day,checked_at,payer,description,total_cents,due_cents,xero_status,state';
const pageSize = 25;
const validDay = (value: unknown): value is string => typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) && !value.startsWith('0000') &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

type Range = { from: string; to: string };
type Invoice = {
  kind: 'flight' | 'ground' | 'shared';
  state: 'paid' | 'outstanding' | 'attention';
  total_cents: number | null;
  due_cents: number | null;
  checked_at: string | null;
};

const rows = <T>(result: { data: T; error: unknown }) => {
  if (result.error) throw result.error;
  return result.data;
};

export function dashboardDateRange(body: Record<string, unknown>): Range {
  const { from, to } = body;
  if (!validDay(from) || !validDay(to) || from > to || Date.parse(to) - Date.parse(from) > 366 * 86_400_000) {
    throw new ManualFlightReviewError('Choose a valid date range of up to one year.');
  }
  return { from, to };
}

export function summariseDashboardInvoices(invoices: Invoice[]) {
  const byKind = {
    flight: { count: 0, paid: 0, outstanding: 0, attention: 0 },
    ground: { count: 0, paid: 0, outstanding: 0, attention: 0 },
    shared: { count: 0, paid: 0, outstanding: 0, attention: 0 },
  };
  let settledCents = 0;
  let settledUnconfirmed = 0;
  let dueCents = 0;
  let dueUnconfirmed = 0;
  let lastChecked: string | null = null;
  for (const invoice of invoices) {
    const kind = byKind[invoice.kind];
    kind.count++;
    kind[invoice.state]++;
    if (invoice.checked_at && (!lastChecked || invoice.checked_at > lastChecked)) lastChecked = invoice.checked_at;
    if (invoice.state === 'paid') {
      if (invoice.total_cents === null) settledUnconfirmed++;
      else settledCents += invoice.total_cents;
    }
    if (invoice.state === 'outstanding') {
      if (invoice.due_cents === null) dueUnconfirmed++;
      else dueCents += invoice.due_cents;
    }
  }
  return { byKind, settledCents, settledUnconfirmed, dueCents, dueUnconfirmed, lastChecked };
}

const invoiceQuery = (db: any, range: Range, count = false) => db.from('financial_dashboard_invoices')
  .select(invoiceFields, count ? { count: 'exact' } : undefined).gte('service_day', range.from).lte('service_day', range.to)
  .order('service_day', { ascending: false }).order('invoice_id');

export async function listFinancialDashboardInvoices(db: any, body: Record<string, unknown>) {
  const range = dashboardDateRange(body);
  const page = Number(body.page ?? 0);
  const state = String(body.state ?? '');
  const memberId = String(body.memberId ?? '');
  if (!Number.isSafeInteger(page) || page < 0 || page > 1000 ||
      (state && !['paid', 'outstanding', 'attention'].includes(state)) ||
      (memberId && !validFlightUuid(memberId))) {
    throw new ManualFlightReviewError('Choose valid invoice filters.');
  }

  const query = invoiceQuery(db, range, true);
  const search = typeof body.search === 'string' ? body.search.trim().slice(0, 100) : '';
  if (search) query.ilike('search_text', '%' + search.replace(/[\\%_*]/g, '\\$&') + '%');
  if (state) query.eq('state', state);
  if (memberId) query.eq('member_id', memberId);
  const result = await query.range(page * pageSize, (page + 1) * pageSize - 1);
  return { invoices: rows(result) ?? [], total: result.count ?? 0, pageSize };
}

export async function getFinancialDashboardOverview(db: any, body: Record<string, unknown>) {
  const range = dashboardDateRange(body);
  const count = async (request: any) => {
    const result = await request;
    rows(result);
    return Number(result.count ?? 0);
  };
  const countFlight = async (state: string) => {
    const result = rows<{ total: number }>(await db.rpc('filter_manual_flight_invoices', {
      p_search: null, p_status: state, p_billing: null, p_from: null, p_to: null, p_page: 0,
    }));
    return result.total;
  };
  const [invoices, flightApproval, flightAttention, groundApproval, splitApproval, cases, receipts, topups] = await Promise.all([
    readXeroPages<any>(async page => rows(await invoiceQuery(db, range).range((page - 1) * 100, page * 100 - 1)) ?? []),
    countFlight('awaiting'),
    countFlight('attention'),
    count(db.from('ground_session_logs').select('id', { count: 'exact', head: true })
      .not('billing_pricing_mode', 'is', null).gt('calculated_cost', 0).is('xero_invoice_id', null)),
    count(db.from('flight_logs').select('id', { count: 'exact', head: true }).eq('charge_split_status', 'pending')
      .not('is_test_mode', 'is', true).or('stripe_mode.is.null,stripe_mode.neq.test')),
    count(db.from('payment_reconciliation_cases').select('id', { count: 'exact', head: true }).eq('status', 'open').eq('mode', 'live')),
    count(db.from('account_transactions').select('id', { count: 'exact', head: true }).in('xero_sync_status', ['needs_review', 'syncing'])
      .not('is_test_mode', 'is', true).or('stripe_mode.is.null,stripe_mode.neq.test')),
    count(db.from('account_transactions').select('id', { count: 'exact', head: true }).eq('type', 'topup').eq('verified_status', 'pending')
      .not('is_test_mode', 'is', true).or('stripe_mode.is.null,stripe_mode.neq.test')),
  ]);
  const recent = [...invoices]
    .sort((a, b) => String(b.checked_at ?? '').localeCompare(String(a.checked_at ?? '')))
    .slice(0, 6);

  return { ...summariseDashboardInvoices(invoices), recent, work: { flightApproval, flightAttention, groundApproval, splitApproval, cases, receipts, topups } };
}
