import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowUpRight, Search } from 'lucide-react';
import {
  financeDateRange, financeRangeOptions, invoiceReviewHref, readFinancialDashboard,
  type DashboardInvoice, type FinanceRange,
} from '../../lib/financialDashboard';
import { invoiceAction, invoiceField, invoiceMoney } from './InvoiceReviewControls';
import { PortalSectionLoader } from '../Layout/PortalSectionLoader';

const labels = { flight: 'Flight', ground: 'Ground session', shared: 'Shared payer' };
const states = {
  paid: { label: 'Paid in Xero', classes: 'bg-emerald-50 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200' },
  outstanding: { label: 'Outstanding', classes: 'bg-blue-50 text-blue-900 dark:bg-blue-950 dark:text-blue-200' },
  attention: { label: 'Needs attention', classes: 'bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-200' },
};
const date = new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const checked = new Intl.DateTimeFormat('en-AU', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Australia/Melbourne' });
const money = (cents: number | null) => cents === null ? 'Unconfirmed' : invoiceMoney(cents);

export function FinancialInvoiceList({ invoices, showChecked = false }: { invoices: DashboardInvoice[]; showChecked?: boolean }) {
  return <ul className="divide-y divide-slate-200 dark:divide-slate-700">
    {invoices.map(row => (
      <li key={row.invoice_id} className="grid min-w-0 gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-center sm:gap-4">
        <div className="min-w-0">
          <Link className="break-words font-semibold text-blue-800 hover:underline dark:text-blue-200" to={invoiceReviewHref(row)}>
            {row.payer} <span className="text-xs font-medium">· {row.invoice_number || 'View invoice'}</span>
          </Link>
          <p className="mt-0.5 break-words text-xs text-slate-600 dark:text-slate-300">
            {labels[row.kind]} · {row.description} · {date.format(new Date(row.service_day))}
          </p>
          {showChecked && row.checked_at && <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">Checked {checked.format(new Date(row.checked_at))}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm sm:justify-end sm:text-right">
          <span className={`rounded-full px-2 py-1 text-xs font-semibold ${states[row.state].classes}`}>{states[row.state].label}</span>
          <span className="font-semibold tabular-nums">{row.state === 'paid' ? money(row.total_cents) : row.state === 'outstanding' && row.due_cents !== null ? `${money(row.due_cents)} due` : money(null)}</span>
        </div>
        <a className="inline-flex w-fit items-center gap-1 text-xs font-semibold text-blue-800 underline dark:text-blue-200"
          href={`https://go.xero.com/AccountsReceivable/View.aspx?InvoiceID=${encodeURIComponent(row.invoice_id)}`}
          target="_blank" rel="noreferrer" aria-label={`Open ${row.invoice_number || 'invoice'} in Xero`}>Xero <ArrowUpRight size={13} aria-hidden="true" /></a>
      </li>
    ))}
  </ul>;
}

type InvoicePage = { invoices: DashboardInvoice[]; total: number; pageSize: number };
export function FinancialInvoiceRecords() {
  const [params, setParams] = useSearchParams();
  const preset = params.get('period');
  const period: FinanceRange = financeRangeOptions.find(([key]) => key === preset)?.[0] ?? 'this-month';
  const initialState = params.get('status');
  const state = initialState && Object.hasOwn(states, initialState) ? initialState : '';
  const memberId = params.get('member') ?? '';
  const [search, setSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [page, setPage] = useState(0);
  const [result, setResult] = useState<InvoicePage>();
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let current = true;
    setResult(undefined);
    setError('');
    void readFinancialDashboard<InvoicePage>('financial-dashboard-invoices', {
      ...financeDateRange(period), page, state, search: appliedSearch, memberId,
    }).then(data => { if (current) setResult(data); })
      .catch(error => { if (current) setError(error.message); });
    return () => { current = false; };
  }, [page, period, state, appliedSearch, memberId, revision]);

  function applyFilter(name: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(name, value);
    else next.delete(name);
    setPage(0);
    setParams(next, { replace: true });
  }

  return <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900 sm:p-5" aria-label="Xero invoice records">
    <p className="text-sm text-slate-600 dark:text-slate-300">Flight and ground invoices linked to this portal, including invoices paid with account credit. Dates are flight or session dates in Bendigo.</p>
    <form className="flex flex-wrap items-end gap-3" onSubmit={event => { event.preventDefault(); setPage(0); setAppliedSearch(search.trim()); }}>
      <label className="min-w-48 flex-1 text-sm font-semibold">Search invoices
        <input type="search" value={search} onChange={event => setSearch(event.target.value)}
          placeholder="Name, invoice number or aircraft" className={invoiceField} />
      </label>
      <label className="text-sm font-semibold">Period
        <select value={period} onChange={event => applyFilter('period', event.target.value)} className={invoiceField}>
          {financeRangeOptions.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      <label className="text-sm font-semibold">Invoice status
        <select value={state} onChange={event => applyFilter('status', event.target.value)} className={invoiceField}>
          <option value="">All statuses</option>
          {Object.entries(states).map(([key, { label }]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      <button className={invoiceAction} type="submit"><Search size={15} aria-hidden="true" /> Search</button>
      {memberId && <button className={invoiceAction} type="button" onClick={() => applyFilter('member', '')}>Show all pilots</button>}
    </form>
    {error ? <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-amber-800 dark:text-amber-200">{error}
      <button type="button" className={invoiceAction} onClick={() => setRevision(current => current + 1)}>Retry</button>
    </div> : !result ? <PortalSectionLoader compact message="Loading linked invoices" /> : <>
      <p role="status" className="text-sm text-slate-600 dark:text-slate-300">{result.total} {result.total === 1 ? 'invoice' : 'invoices'}</p>
      {result.invoices.length ? <FinancialInvoiceList invoices={result.invoices} showChecked /> : <p className="py-4 text-sm">No linked invoices match these filters.</p>}
      {result.total > result.pageSize && <nav aria-label="Invoice result pages" className="flex flex-wrap items-center gap-3 text-sm">
        <button className={invoiceAction} type="button" disabled={page === 0} onClick={() => setPage(current => current - 1)}>Previous</button>
        <span>Page {page + 1} of {Math.ceil(result.total / result.pageSize)}</span>
        <button className={invoiceAction} type="button" disabled={(page + 1) * result.pageSize >= result.total} onClick={() => setPage(current => current + 1)}>Next</button>
      </nav>}
    </>}
  </section>;
}
