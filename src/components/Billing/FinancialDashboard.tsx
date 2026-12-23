import { Suspense } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import {
  ClipboardCheck, FileText, LayoutGrid, ShieldCheck, Split, Users, Wallet,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useFinancialProviders } from '../../context/financialProviderState';
import { useBillingAccounts } from '../../hooks/useBillingAccounts';
import { lazyWithRecovery as lazy } from '../../lib/lazyWithRecovery';
import { can, hasRole } from '../../utils/rbac';
import { xeroSyncQueueLink } from '../../utils/settingsDeepLink';
import type { FinancialProviderCapabilities } from '../../types/financialProviders';
import { PortalSectionLoader } from '../Layout/PortalSectionLoader';
import { StripeTestModeBanner } from './StripeTestModeBanner';
import { FinanceOverview } from './FinanceOverview';
import { FinancialInvoiceRecords } from './FinancialInvoiceRecords';
import { invoiceAction } from './InvoiceReviewControls';

const ManualFlightInvoiceApprovals = lazy(() => import('./ManualFlightInvoiceApprovals').then(m => ({ default: m.ManualFlightInvoiceApprovals })));
const GroundSessionInvoiceApprovals = lazy(() => import('./GroundSessionInvoiceApprovals').then(m => ({ default: m.GroundSessionInvoiceApprovals })));
const SharedFlightCharges = lazy(() => import('./SharedFlightCharges').then(m => ({ default: m.SharedFlightCharges })));
const FlightChargeSplitApprovals = lazy(() => import('./FlightChargeSplitApprovals').then(m => ({ default: m.FlightChargeSplitApprovals })));
const PaymentReconciliation = lazy(() => import('./PaymentReconciliation').then(m => ({ default: m.PaymentReconciliation })));
const TransactionsTab = lazy(() => import('./TransactionsTab').then(m => ({ default: m.TransactionsTab })));
const PilotAccountsTab = lazy(() => import('./PilotAccountsTab').then(m => ({ default: m.PilotAccountsTab })));
const ReadOnlyBillingView = lazy(() => import('./ReadOnlyBillingView').then(m => ({ default: m.ReadOnlyBillingView })));

const sections = [
  { id: 'overview', label: 'Overview', icon: LayoutGrid },
  { id: 'flight-invoices', label: 'Flight invoices', icon: ClipboardCheck },
  { id: 'ground-invoices', label: 'Ground invoices', icon: FileText },
  { id: 'shared-flights', label: 'Shared flights', icon: Users },
  { id: 'split-approvals', label: 'Split charges', icon: Split },
  { id: 'transactions', label: 'Transactions', icon: FileText },
  { id: 'accounts', label: 'Pilot accounts', icon: Wallet },
  { id: 'reconciliation', label: 'Reconciliation', icon: ShieldCheck },
] as const;

type Section = typeof sections[number]['id'];
const sectionUrl = (id: Section) => id === 'overview' ? '/financial-dashboard' : `/financial-dashboard?view=${id}`;
const cardClass = 'rounded-2xl border border-gray-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900';
const focusClass = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900';

function sectionAvailable(id: Section, capabilities: FinancialProviderCapabilities) {
  const billingEnabled = capabilities.billingActionsEnabled === true;
  switch (id) {
    case 'transactions': return capabilities.xero.accountingAvailable || (billingEnabled && capabilities.financeEnabled);
    case 'accounts': return capabilities.xero.accountingAvailable;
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
  const canSeePortalTransactions = billingEnabled && capabilities.financeEnabled;
  const showInvoiceRecords = capabilities.xero.accountingAvailable &&
    (params.get('records') === 'invoices' || !canSeePortalTransactions);
  const activeSection = sectionsAvailable.find(section => section.id === params.get('view')) ?? sections[0];
  const view = activeSection.id;
  const loadAccounts = (view === 'transactions' && !showInvoiceRecords) || view === 'accounts';
  const billing = useBillingAccounts({
    enabled: authorised && !loading && !error && loadAccounts && billingEnabled && capabilities.financeEnabled,
    includePilotAccounts: view === 'accounts',
    stripeAvailable: capabilities.stripe.paymentsAvailable,
    xeroAvailable: capabilities.xero.accountingAvailable,
  });

  if (!authorised) return <Navigate to="/" replace />;
  if (params.get('view') === 'xero-sync' && hasRole(user, 'admin')) {
    return <Navigate to={xeroSyncQueueLink} replace />;
  }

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

        {view === 'overview' ? <FinanceOverview capabilities={capabilities}
          canSeeTransactions={canSeePortalTransactions}
          canSeeReconciliation={sectionAvailable('reconciliation', capabilities)}
          canSeeSplit={sectionAvailable('split-approvals', capabilities)} /> : (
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
              {view === 'split-approvals' && <div className={`${cardClass} p-4 sm:p-5`}><FlightChargeSplitApprovals /></div>}
              {view === 'transactions' && <>
                <nav aria-label="Transaction records" className="flex flex-wrap gap-2">
                  {canSeePortalTransactions &&
                    <Link className={invoiceAction} aria-current={showInvoiceRecords ? undefined : 'page'}
                      to="/financial-dashboard?view=transactions">Portal transactions</Link>}
                  {capabilities.xero.accountingAvailable && <Link className={invoiceAction} aria-current={showInvoiceRecords ? 'page' : undefined}
                    to="/financial-dashboard?view=transactions&records=invoices">Xero invoices</Link>}
                </nav>
                {showInvoiceRecords ? <FinancialInvoiceRecords /> : <TransactionsTab key={params.get('type')} billing={billing} initialTopups={params.get('type') === 'topup'} />}
              </>}
              {view === 'accounts' && (billingEnabled && capabilities.financeEnabled ? <PilotAccountsTab billing={billing} /> :
                <div className={cardClass}><ReadOnlyBillingView canManage showInvoices embedded /></div>)}
              {view === 'reconciliation' && <div className={`${cardClass} p-4 sm:p-5`}><PaymentReconciliation /></div>}
            </Suspense>
          </section>
        )}
      </>}
    </div>
  );
}
