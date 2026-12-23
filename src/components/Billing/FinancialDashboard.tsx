import { Suspense } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import {
  ArrowRight, ArrowUpRight, ClipboardCheck, CreditCard, FileText, Gift, GitBranch, Landmark,
  LayoutGrid, RefreshCw, ShieldCheck, Split, Users, Wallet,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useFinancialProviders } from '../../context/financialProviderState';
import { useBillingAccounts } from '../../hooks/useBillingAccounts';
import { lazyWithRecovery as lazy } from '../../lib/lazyWithRecovery';
import { can } from '../../utils/rbac';
import type { FinancialProviderCapabilities } from '../../types/financialProviders';
import { PortalSectionLoader } from '../Layout/PortalSectionLoader';
import { StripeTestModeBanner } from './StripeTestModeBanner';

const ManualFlightInvoiceApprovals = lazy(() => import('./ManualFlightInvoiceApprovals').then(m => ({ default: m.ManualFlightInvoiceApprovals })));
const GroundSessionInvoiceApprovals = lazy(() => import('./GroundSessionInvoiceApprovals').then(m => ({ default: m.GroundSessionInvoiceApprovals })));
const SharedFlightCharges = lazy(() => import('./SharedFlightCharges').then(m => ({ default: m.SharedFlightCharges })));
const FlightChargeSplitApprovals = lazy(() => import('./FlightChargeSplitApprovals').then(m => ({ default: m.FlightChargeSplitApprovals })));
const PaymentReconciliation = lazy(() => import('./PaymentReconciliation').then(m => ({ default: m.PaymentReconciliation })));
const TransactionsTab = lazy(() => import('./TransactionsTab').then(m => ({ default: m.TransactionsTab })));
const PilotAccountsTab = lazy(() => import('./PilotAccountsTab').then(m => ({ default: m.PilotAccountsTab })));
const ReadOnlyBillingView = lazy(() => import('./ReadOnlyBillingView').then(m => ({ default: m.ReadOnlyBillingView })));
const XeroSyncQueueCard = lazy(() => import('../Settings/XeroSyncQueueCard').then(m => ({ default: m.XeroSyncQueueCard })));

const sections = [
  { id: 'overview', label: 'Overview', icon: LayoutGrid },
  { id: 'flight-invoices', label: 'Flight invoices', icon: ClipboardCheck },
  { id: 'ground-invoices', label: 'Ground invoices', icon: FileText },
  { id: 'shared-flights', label: 'Shared flights', icon: Users },
  { id: 'split-approvals', label: 'Split charges', icon: Split },
  { id: 'transactions', label: 'Transactions', icon: FileText },
  { id: 'accounts', label: 'Pilot accounts', icon: Wallet },
  { id: 'reconciliation', label: 'Reconciliation', icon: ShieldCheck },
  { id: 'xero-sync', label: 'Xero queue', icon: GitBranch },
] as const;

type Section = typeof sections[number]['id'];
const sectionUrl = (id: Section) => id === 'overview' ? '/financial-dashboard' : `/financial-dashboard?view=${id}`;
const cardClass = 'rounded-2xl border border-gray-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900';
const statusTone = {
  active: 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-200',
  limited: 'bg-amber-50 text-amber-900 dark:bg-amber-950/70 dark:text-amber-200',
  off: 'bg-gray-100 text-gray-700 dark:bg-slate-800 dark:text-slate-300',
};
const focusClass = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900';

function sectionAvailable(id: Section, capabilities: FinancialProviderCapabilities) {
  const billingEnabled = capabilities.billingActionsEnabled === true;
  switch (id) {
    case 'transactions': return billingEnabled && capabilities.financeEnabled;
    case 'accounts': return capabilities.xero.accountingAvailable;
    case 'xero-sync': return !billingEnabled || capabilities.xero.accountingAvailable;
    case 'reconciliation': return billingEnabled;
    case 'split-approvals': return !billingEnabled || capabilities.financeEnabled;
    default: return true;
  }
}

export function FinancialDashboard() {
  const { user } = useAuth();
  const authorised = can(user, 'view-billing');
  const { capabilities, loading, error, refresh } = useFinancialProviders(authorised);
  const [params] = useSearchParams();
  const billingEnabled = capabilities.billingActionsEnabled === true;
  const sectionsAvailable = sections.filter(section => sectionAvailable(section.id, capabilities));
  const activeSection = sectionsAvailable.find(section => section.id === params.get('view')) ?? sections[0];
  const view = activeSection.id;
  const loadAccounts = view === 'transactions' || view === 'accounts' || view === 'split-approvals';
  const billing = useBillingAccounts({
    enabled: authorised && !loading && !error && loadAccounts && billingEnabled && capabilities.financeEnabled,
    includePilotAccounts: view === 'accounts',
    stripeAvailable: capabilities.stripe.paymentsAvailable,
    xeroAvailable: capabilities.xero.accountingAvailable,
  });

  if (!authorised) return <Navigate to="/" replace />;

  return (
    <div className="mx-auto min-w-0 max-w-[96rem] space-y-4 p-3 sm:space-y-6 sm:p-6">
      <header className={`${cardClass} flex items-center gap-3 p-4 sm:gap-4 sm:p-6`}>
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300">
          <Wallet className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h1 className="text-xl font-bold tracking-tight text-gray-900 dark:text-slate-100 sm:text-2xl">Financial Dashboard</h1>
          <p className="mt-1 text-sm text-gray-600 dark:text-slate-300">Review flight charges, check pilot accounts and follow payments through Xero.</p>
        </div>
      </header>

      {loading ? <PortalSectionLoader message="Checking billing availability" /> : error ? (
        <div role="alert" className={`${cardClass} flex flex-wrap items-center justify-between gap-3 p-4 text-sm`}>
          <p className="text-gray-700 dark:text-slate-200">{error}</p>
          <button type="button" onClick={() => void refresh()} className={`${focusClass} rounded-lg border border-gray-200 px-3 py-2 font-semibold text-blue-700 dark:border-slate-700 dark:text-blue-300`}>Try again</button>
        </div>
      ) : <>
        <StripeTestModeBanner compact />
        <nav aria-label="Financial dashboard sections" className={`${cardClass} flex flex-wrap gap-1.5 p-2`}>
          {sectionsAvailable.map(({ id, label, icon: Icon }) => (
            <Link key={id} to={sectionUrl(id)} aria-current={id === view ? 'page' : undefined}
              className={`app-tab-button ${focusClass} ${id === view ? 'app-tab-button-active' : ''}`}>
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              {label}
            </Link>
          ))}
        </nav>

        {view === 'overview' ? <FinanceOverview capabilities={capabilities} refresh={refresh} /> : (
          <section aria-labelledby="finance-section-heading" className="min-w-0 space-y-3">
            <h2 id="finance-section-heading" className="px-1 text-lg font-semibold tracking-tight text-gray-900 dark:text-slate-100">{activeSection.label}</h2>
            {loadAccounts && billing.loadWarning && billingEnabled && (
              <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
                <p>{billing.loadWarning}</p>
                <button type="button" onClick={() => void billing.refetch()} className={`${focusClass} rounded-md px-2 py-1 font-semibold underline`}>Retry account data</button>
              </div>
            )}
            <Suspense fallback={<PortalSectionLoader message={`Opening ${activeSection.label.toLowerCase()}`} />}>
              {view === 'flight-invoices' && <div className={`${cardClass} p-4 sm:p-5`}><ManualFlightInvoiceApprovals /></div>}
              {view === 'ground-invoices' && <div className={`${cardClass} p-4 sm:p-5`}><GroundSessionInvoiceApprovals /></div>}
              {view === 'shared-flights' && <SharedFlightCharges xeroConnected={capabilities.xero.accountingAvailable}
                manualBillingAvailable={capabilities.xero.manualSharedFlightBillingAvailable === true}
                postingPaused={capabilities.flightInvoicePolicy?.postingEnabled === false}
                creditPaused={capabilities.flightInvoicePolicy?.creditEnabled === false} />}
              {view === 'split-approvals' && <div className={`${cardClass} p-4 sm:p-5`}><FlightChargeSplitApprovals billing={billing} allowCollection={billingEnabled} /></div>}
              {view === 'transactions' && <TransactionsTab billing={billing} />}
              {view === 'accounts' && (billingEnabled && capabilities.financeEnabled ? <PilotAccountsTab billing={billing} /> :
                <div className={cardClass}><ReadOnlyBillingView canManage showInvoices embedded /></div>)}
              {view === 'reconciliation' && <div className={`${cardClass} p-4 sm:p-5`}><PaymentReconciliation /></div>}
              {view === 'xero-sync' && <XeroSyncQueueCard />}
            </Suspense>
          </section>
        )}
      </>}
    </div>
  );
}

function FinanceOverview({ capabilities, refresh }: { capabilities: FinancialProviderCapabilities; refresh: () => Promise<void> }) {
  const billingEnabled = capabilities.billingActionsEnabled === true;
  const stripeStatus = !capabilities.stripe.connected ? 'Disconnected' :
    capabilities.stripe.mode === 'test' ? 'Test mode' : 'Live connection';
  const xeroStatus = !capabilities.xero.connected ? 'Disconnected' :
    capabilities.xero.connectionMode === 'posting' ? 'Posting connection' :
    capabilities.xero.connectionMode === 'draft_only' ? 'Draft preparation' : 'Read-only connection';

  return (
    <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(16rem,1fr)] lg:gap-5">
      <section aria-labelledby="finance-review-heading" className={`${cardClass} min-w-0 p-4 sm:p-6`}>
        <h2 id="finance-review-heading" className="text-lg font-semibold tracking-tight text-gray-900 dark:text-slate-100">Review and approve</h2>
        <Link to={sectionUrl('flight-invoices')}
          className={`${focusClass} mt-4 flex min-w-0 flex-wrap items-center gap-3 rounded-xl border border-blue-100 bg-blue-50 p-4 text-blue-950 transition-colors hover:border-blue-300 hover:bg-blue-100/70 dark:border-blue-900 dark:bg-blue-950/60 dark:text-blue-100 dark:hover:bg-blue-950 sm:flex-nowrap sm:gap-4`}>
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-white text-blue-700 shadow-sm dark:bg-blue-900 dark:text-blue-100">
            <ClipboardCheck className="h-5 w-5" aria-hidden="true" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">Flight invoice approvals</span>
            <span className="mt-1 block text-sm leading-5 text-blue-900 dark:text-blue-200">Check the rate and amount before creating an invoice. Apply available Xero credit after approval.</span>
          </span>
          <ArrowRight className="h-5 w-5 shrink-0 text-blue-700 dark:text-blue-300" aria-hidden="true" />
        </Link>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <OverviewLink href={sectionUrl('ground-invoices')} title="Ground invoice approvals" description="Review ground sessions and match their payments in Xero." icon={FileText} />
          <OverviewLink href={sectionUrl('shared-flights')} title="Shared payer invoices" description="Review each payer’s invoice and account credit on a shared flight." icon={Users} />
          {sectionAvailable('split-approvals', capabilities) && <OverviewLink href={sectionUrl('split-approvals')} title="Split charge approvals" description="Approve the member and club portions, including complimentary or maintenance time." icon={Split} />}
          <OverviewLink href="/membership" title="Membership invoices" description="Review membership fees, create invoices and apply prepaid funds." icon={Users} />
          {capabilities.stripe.paymentsAvailable && <OverviewLink href="/gift-vouchers?tab=recent" title="Gift voucher payments" description="Review voucher purchases and redemptions. Voucher value is tracked in Xero until redeemed." icon={Gift} />}
        </div>
      </section>

      <section aria-labelledby="finance-connections-heading" className={`${cardClass} min-w-0 p-4 sm:p-6`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="finance-connections-heading" className="text-lg font-semibold tracking-tight text-gray-900 dark:text-slate-100">Billing connections</h2>
          <button type="button" onClick={() => void refresh()} aria-label="Refresh billing connections"
            className={`${focusClass} grid h-9 w-9 place-items-center rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800`}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <dl className="mt-3 divide-y divide-gray-100 text-sm dark:divide-slate-800">
          <ConnectionStatus label="Xero" value={xeroStatus} icon={Landmark}
            tone={!capabilities.xero.connected ? 'off' : capabilities.xero.connectionMode === 'posting' ? 'active' : 'limited'} />
          <ConnectionStatus label="Stripe" value={stripeStatus} icon={CreditCard}
            tone={!capabilities.stripe.connected ? 'off' : capabilities.stripe.mode === 'test' ? 'limited' : 'active'} />
          <ConnectionStatus label="General billing" value={billingEnabled ? 'Enabled' : 'Paused'}
            tone={billingEnabled ? 'active' : 'off'} />
          {capabilities.flightInvoicePolicy && <>
            <ConnectionStatus label="Flight invoice posting"
              value={capabilities.flightInvoicePolicy.postingEnabled && capabilities.flightInvoicePolicy.xeroPostingEnabled ? 'Manual approval' : 'Paused'}
              tone={capabilities.flightInvoicePolicy.postingEnabled && capabilities.flightInvoicePolicy.xeroPostingEnabled ? 'active' : 'off'} />
            <ConnectionStatus label="Xero flight status checks" value={capabilities.flightInvoicePolicy.statusSyncEnabled ? 'Automatic' : 'Manual refresh'}
              tone={capabilities.flightInvoicePolicy.statusSyncEnabled ? 'active' : 'limited'} />
          </>}
        </dl>
        <Link to="/settings?tab=integrations" className={`${focusClass} mt-2 inline-flex min-h-10 items-center gap-2 rounded-md text-sm font-semibold text-blue-700 hover:underline dark:text-blue-300`}>
          Manage integrations <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      </section>

      <section aria-labelledby="finance-records-heading" className={`${cardClass} min-w-0 p-4 sm:p-6 lg:col-span-2`}>
          <h2 id="finance-records-heading" className="text-lg font-semibold tracking-tight text-gray-900 dark:text-slate-100">Accounts and payment records</h2>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {sectionAvailable('transactions', capabilities) && <OverviewLink href={sectionUrl('transactions')} title="Transactions" description="Find receipts, top-ups and outstanding flight charges." icon={FileText} />}
            {sectionAvailable('accounts', capabilities) && <OverviewLink href={sectionUrl('accounts')} title="Pilot accounts" description="Find a member and check prepaid credit and account activity." icon={Wallet} />}
            {sectionAvailable('reconciliation', capabilities) && <OverviewLink href={sectionUrl('reconciliation')} title="Reconciliation" description="Review refunds, disputes and payments that need checking." icon={ShieldCheck} />}
            {sectionAvailable('xero-sync', capabilities) && <OverviewLink href={sectionUrl('xero-sync')} title="Xero queue" description="Check what has synced and which jobs need attention." icon={GitBranch} />}
          </div>
      </section>
    </div>
  );
}

function ConnectionStatus({ label, value, icon: Icon, tone }: {
  label: string;
  value: string;
  icon?: typeof Landmark;
  tone: keyof typeof statusTone;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
      <dt className="flex items-center gap-2 font-medium text-gray-900 dark:text-slate-100">
        {Icon && <Icon className="h-4 w-4 text-gray-500 dark:text-slate-400" aria-hidden="true" />}{label}
      </dt>
      <dd className={`rounded-full px-2.5 py-1 text-xs font-semibold ${statusTone[tone]}`}>{value}</dd>
    </div>
  );
}

function OverviewLink({ href, title, description, icon: Icon }: { href: string; title: string; description: string; icon: typeof Users }) {
  return (
    <Link to={href}
      className={`${focusClass} flex min-w-0 items-start gap-3 rounded-xl border border-gray-200 p-3 hover:border-blue-200 hover:bg-gray-50 dark:border-slate-700 dark:hover:border-blue-800 dark:hover:bg-slate-800/60 sm:p-4`}>
      <Icon className="mt-0.5 h-5 w-5 shrink-0 text-blue-700 dark:text-blue-300" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-gray-900 dark:text-slate-100">{title}</span>
        <span className="mt-1 block text-sm leading-5 text-gray-600 dark:text-slate-300">{description}</span>
      </span>
      <ArrowRight className="mt-0.5 h-4 w-4 shrink-0 text-gray-500 dark:text-slate-400" aria-hidden="true" />
    </Link>
  );
}
