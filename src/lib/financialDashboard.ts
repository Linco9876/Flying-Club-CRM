import { supabase } from './supabase';
import { getSupabaseFunctionErrorMessage } from './supabaseFunctionErrors';

export type DashboardInvoiceKind = 'flight' | 'ground' | 'shared';
export type DashboardInvoiceState = 'paid' | 'outstanding' | 'attention';

export interface DashboardInvoice {
  kind: DashboardInvoiceKind;
  state: DashboardInvoiceState;
  record_id: string;
  invoice_id: string;
  invoice_number: string | null;
  service_day: string;
  checked_at: string | null;
  payer: string;
  description: string;
  total_cents: number | null;
  due_cents: number | null;
  xero_status: string | null;
}

export interface FinancialOverview {
  byKind: Record<DashboardInvoiceKind, { count: number; paid: number; outstanding: number; attention: number }>;
  settledCents: number;
  settledUnconfirmed: number;
  dueCents: number;
  dueUnconfirmed: number;
  lastChecked: string | null;
  recent: DashboardInvoice[];
  work: { flightApproval: number; flightAttention: number; groundApproval: number; splitApproval: number; cases: number; receipts: number; topups: number };
}

export const financeRangeOptions = [
  ['this-month', 'This month'],
  ['last-month', 'Last month'],
  ['last-30', 'Last 30 days'],
  ['this-financial-year', 'This financial year'],
  ['last-financial-year', 'Last financial year'],
  ['this-year', 'This calendar year'],
] as const;
export type FinanceRange = typeof financeRangeOptions[number][0];

const clubDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Australia/Melbourne', year: 'numeric', month: '2-digit', day: '2-digit',
});
const day = (date: Date) => date.toISOString().slice(0, 10);

export function financeDateRange(period: FinanceRange, now = new Date()) {
  const today = clubDate.format(now);
  const [year, month, date] = today.split('-').map(Number);
  if (period === 'last-month') return {
    from: day(new Date(Date.UTC(year, month - 2, 1))),
    to: day(new Date(Date.UTC(year, month - 1, 0))),
  };
  if (period === 'last-30') return { from: day(new Date(Date.UTC(year, month - 1, date - 29))), to: today };
  const financialYearStart = month >= 7 ? year : year - 1;
  if (period === 'this-financial-year') return { from: `${financialYearStart}-07-01`, to: today };
  if (period === 'last-financial-year') return { from: `${financialYearStart - 1}-07-01`, to: `${financialYearStart}-06-30` };
  return { from: period === 'this-year' ? `${year}-01-01` : `${today.slice(0, 7)}-01`, to: today };
}

export async function readFinancialDashboard<T>(action: 'financial-dashboard-overview' | 'financial-dashboard-invoices', body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke<T & { error?: string }>('xero-sync', { body: { action, ...body } });
  if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'Could not load the financial records.'));
  if (!data || data.error) throw new Error(data?.error || 'The portal returned no financial records. Please try again.');
  return data;
}

export const invoiceReviewHref = (row: DashboardInvoice) => {
  const params = row.kind === 'ground'
    ? new URLSearchParams({ view: 'ground-invoices', session: row.record_id })
    : new URLSearchParams({ view: row.kind === 'shared' ? 'shared-flights' : 'flight-invoices', flight: row.record_id });
  return `/financial-dashboard?${params}`;
};
