import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, CheckCircle2, Clock3, RefreshCw } from 'lucide-react';
import { financeDateRange, financeRangeOptions, readFinancialDashboard, type FinancialOverview, type FinanceRange } from '../../lib/financialDashboard';
import type { FinancialProviderCapabilities } from '../../types/financialProviders';
import { FinancialInvoiceList } from './FinancialInvoiceRecords';
import { invoiceAction, invoiceField, invoiceMoney } from './InvoiceReviewControls';
import { PortalSectionLoader } from '../Layout/PortalSectionLoader';

const panel = 'min-w-0 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900 sm:p-5';
const heading = 'text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100';
const muted = 'text-sm text-slate-600 dark:text-slate-300';
const localTime = new Intl.DateTimeFormat('en-AU', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Australia/Melbourne' });
const kinds = [['flight', 'Flight'], ['ground', 'Ground'], ['shared', 'Shared payer']] as const;

export function FinanceOverview({ capabilities, canSeeTransactions, canSeeReconciliation, canSeeSplit }: {
  capabilities: FinancialProviderCapabilities;
  canSeeTransactions: boolean;
  canSeeReconciliation: boolean;
  canSeeSplit: boolean;
}) {
  const [period, setPeriod] = useState<FinanceRange>('this-month');
  const [overview, setOverview] = useState<FinancialOverview>();
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let current = true;
    setOverview(undefined);
    setError('');
    void readFinancialDashboard<FinancialOverview>('financial-dashboard-overview', financeDateRange(period))
      .then(data => { if (current) setOverview(data); })
      .catch(error => { if (current) setError(error.message); });
    return () => { current = false; };
  }, [period, revision]);

  const invoiceUrl = (status = '') => `/financial-dashboard?view=transactions&records=invoices&period=${period}${status ? `&status=${status}` : ''}`;
  const work = overview ? [
    { count: overview.work.flightAttention, label: 'Flight charges need attention', to: '/financial-dashboard?view=flight-invoices&status=attention' },
    { count: overview.work.flightApproval, label: 'Flight charges await approval', to: '/financial-dashboard?view=flight-invoices&status=awaiting' },
    { count: overview.work.groundApproval, label: 'Ground charges await approval', to: '/financial-dashboard?view=ground-invoices' },
    { count: canSeeSplit ? overview.work.splitApproval : 0, label: 'Charge splits await approval', to: '/financial-dashboard?view=split-approvals' },
    { count: canSeeReconciliation ? overview.work.cases + overview.work.receipts : 0, label: 'Payments need reconciliation', to: '/financial-dashboard?view=reconciliation' },
    { count: canSeeTransactions ? overview.work.topups : 0, label: 'Top-ups await verification', to: '/financial-dashboard?view=transactions&records=portal&type=topup' },
  ].filter(item => item.count > 0) : [];
  const counts = overview ? Object.values(overview.byKind).reduce((total, row) => ({
    paid: total.paid + row.paid, outstanding: total.outstanding + row.outstanding, attention: total.attention + row.attention,
  }), { paid: 0, outstanding: 0, attention: 0 }) : null;

  return <div className="space-y-4 sm:space-y-5">
    <section className={panel} aria-labelledby="finance-activity">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="finance-activity" className={heading}>Invoice activity</h2>
          <p className={`mt-1 ${muted}`}>Linked Xero invoices by flight or session date. Settled invoices include payments and applied credit.</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm font-semibold">Period
            <select className={invoiceField} value={period} onChange={event => setPeriod(event.target.value as FinanceRange)}>
              {financeRangeOptions.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </label>
          <button type="button" className={invoiceAction} aria-label="Refresh financial overview" onClick={() => setRevision(current => current + 1)}>
            <RefreshCw size={16} aria-hidden="true" />
          </button>
        </div>
      </div>
      {error ? <p role="alert" className="mt-4 text-sm text-amber-800 dark:text-amber-200">{error}</p>
        : overview && counts ? <>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-emerald-100 bg-emerald-50 p-4 text-emerald-950 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-100">
              <p className="flex items-center gap-2 text-sm font-semibold"><CheckCircle2 size={16} aria-hidden="true" /> Settled in Xero</p>
              <p className="mt-1 text-3xl font-bold tabular-nums">{counts.paid && counts.paid === overview.settledUnconfirmed ? 'Unconfirmed' : invoiceMoney(overview.settledCents)}</p>
              <p className="mt-1 text-sm">{counts.paid} settled {counts.paid === 1 ? 'invoice' : 'invoices'}{overview.settledUnconfirmed ? ` · ${overview.settledUnconfirmed} totals unconfirmed` : ''}</p>
            </div>
            <div className="rounded-xl border border-blue-100 bg-blue-50 p-4 text-blue-950 dark:border-blue-900 dark:bg-blue-950/60 dark:text-blue-100">
              <p className="flex items-center gap-2 text-sm font-semibold"><Clock3 size={16} aria-hidden="true" /> Outstanding in Xero</p>
              <p className="mt-1 text-3xl font-bold tabular-nums">{counts.outstanding && counts.outstanding === overview.dueUnconfirmed ? 'Unconfirmed' : invoiceMoney(overview.dueCents)}</p>
              <p className="mt-1 text-sm">{counts.outstanding} open {counts.outstanding === 1 ? 'invoice' : 'invoices'}{overview.dueUnconfirmed ? ` · ${overview.dueUnconfirmed} balances unconfirmed` : ''}</p>
            </div>
          </div>
          <div className="mt-4 grid gap-2 sm:grid-cols-3">
            {kinds.map(([kind, label]) => {
              const record = overview.byKind[kind];
              return <div className="rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-700" key={kind}>
                <p className="font-semibold">{label}</p>
                <p className={muted}>{record.paid} settled · {record.outstanding} outstanding{record.attention ? ` · ${record.attention} need attention` : ''}</p>
              </div>;
            })}
          </div>
          <p className={`mt-3 ${muted}`}>{overview.lastChecked ? `Latest Xero check ${localTime.format(new Date(overview.lastChecked))} Bendigo time` : 'No Xero status checks recorded for this period.'}</p>
          {counts.attention > 0 && <Link className={`${invoiceAction} mt-3`} to={invoiceUrl('attention')}>Review {counts.attention} linked {counts.attention === 1 ? 'invoice' : 'invoices'} needing attention</Link>}
        </> : <div className="pt-4"><PortalSectionLoader compact message="Loading invoice activity" /></div>}
    </section>

    {overview && <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(17rem,1fr)] sm:gap-5">
      <section className={panel} aria-labelledby="finance-recent">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="finance-recent" className={heading}>Recently checked invoices</h2>
          {capabilities.xero.accountingAvailable && <Link className={invoiceAction} to={invoiceUrl()}>All linked invoices <ArrowRight size={14} aria-hidden="true" /></Link>}
        </div>
        {overview.recent.length ? <FinancialInvoiceList invoices={overview.recent} /> : <p className={`mt-3 ${muted}`}>No linked invoices in this period.</p>}
      </section>
      <section className={panel} aria-labelledby="finance-work">
        <h2 id="finance-work" className={heading}>Needs your action</h2>
        <p className={`mt-1 ${muted}`}>Open work across all dates.</p>
        {work.length ? <ul className="mt-2 divide-y divide-slate-200 dark:divide-slate-700">{work.map(item => (
          <li key={item.to}><Link to={item.to} className="flex items-center gap-3 py-3 text-sm font-semibold text-blue-800 hover:underline dark:text-blue-200">
            <span className="rounded-md bg-blue-50 px-2 py-1 tabular-nums dark:bg-blue-950">{item.count}</span>
            <span className="flex-1">{item.label}</span><ArrowRight size={15} aria-hidden="true" />
          </Link></li>
        ))}</ul> : <p className={`mt-3 ${muted}`}>No items waiting in the billing queues.</p>}
      </section>
    </div>}

    <details className={panel}>
      <summary className="cursor-pointer font-semibold">Billing and sync status</summary>
      <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <div><dt className={muted}>Xero</dt><dd>{capabilities.xero.connected ? 'Connected' : 'Disconnected'}</dd></div>
        <div><dt className={muted}>Invoice posting</dt><dd>{capabilities.flightInvoicePolicy?.postingEnabled && capabilities.flightInvoicePolicy.xeroPostingEnabled ? 'Manual approval' : 'Paused'}</dd></div>
        <div><dt className={muted}>Xero status checks</dt><dd>{capabilities.flightInvoicePolicy?.statusSyncEnabled ? 'Automatic' : 'Manual refresh'}</dd></div>
        <div><dt className={muted}>Stripe</dt><dd>{capabilities.stripe.connected ? capabilities.stripe.mode === 'test' ? 'Test mode' : 'Connected' : 'Disconnected'}</dd></div>
      </dl>
      <Link className={`${invoiceAction} mt-3`} to="/settings?tab=integrations">Manage integrations <ArrowUpRight size={14} aria-hidden="true" /></Link>
    </details>
  </div>;
}
