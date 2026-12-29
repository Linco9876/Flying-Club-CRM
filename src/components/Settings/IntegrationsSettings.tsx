import React, { useState } from 'react';
import { ChevronRight, RefreshCw } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useFinancialProviders } from '../../context/financialProviderState';
import { financialProviderModeDescription } from '../../utils/financialProviderPresentation';
import { useStripeIntegration } from './StripeIntegrationCard';
import { useXeroIntegration } from './XeroIntegrationCard';

interface IntegrationsSettingsProps {
  canEdit: boolean;
  onFormChange: () => void;
}

export const IntegrationsSettings: React.FC<IntegrationsSettingsProps> = (props) => {
  const { user } = useAuth();
  if (!(user?.roles?.length ? user.roles : [user?.role]).includes('admin')) return null;
  return <AdminIntegrations {...props} />;
};

function AdminIntegrations({ canEdit, onFormChange }: IntegrationsSettingsProps) {
  const { search } = useLocation();
  const [selected, setSelected] = useState<'xero' | 'stripe'>(() =>
    new URLSearchParams(search).has('stripe_connect') ? 'stripe' : 'xero',
  );
  const { capabilities, loading, error, refresh } = useFinancialProviders();
  const xero = useXeroIntegration({ canEdit, onFormChange });
  const stripe = useStripeIntegration({ canEdit });
  const services = { xero, stripe };
  const refreshing = loading || xero.busy || stripe.busy;
  const refreshAll = () => {
    void refresh();
    void xero.refresh();
    void stripe.refresh();
  };

  return (
    <div className="min-w-0 space-y-6 p-4 sm:p-6">
      <header className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-gray-900 dark:text-white">Integrations</h2>
          <p aria-live="polite" className="mt-1 text-sm leading-relaxed text-gray-600 dark:text-gray-300">
            {loading
              ? 'Checking financial services…'
              : error ||
                (capabilities.financeEnabled
                  ? financialProviderModeDescription(capabilities)
                  : 'Select a service to check its connection and payment options.')}
          </p>
        </div>
        <button
          type="button"
          onClick={refreshAll}
          disabled={refreshing || xero.dirty}
          className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-lg border border-gray-300 px-3 text-sm font-semibold text-gray-700 hover:bg-gray-50 focus-visible:outline-blue-600 disabled:opacity-60 dark:border-slate-600 dark:text-gray-100 dark:hover:bg-slate-800"
        >
          <RefreshCw aria-hidden="true" className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </header>
      <div role="group" aria-label="Choose a service" className="space-y-2">
        {(['xero', 'stripe'] as const).map((key) => {
          const service = services[key];
          const selectedRow = selected === key;
          const title = key === 'xero' ? 'Xero' : 'Stripe';
          return (
            <button
              key={key}
              type="button"
              aria-pressed={selectedRow}
              aria-controls={key + '-settings'}
              onClick={() => setSelected(key)}
              className={`flex w-full min-w-0 items-center gap-3 rounded-xl border px-3 py-4 text-left focus-visible:outline-blue-600 sm:gap-4 sm:px-5 ${
                selectedRow
                  ? 'border-blue-500 bg-blue-50 dark:border-blue-400 dark:bg-blue-950/40'
                  : 'border-gray-200 hover:bg-gray-50 dark:border-slate-700 dark:hover:bg-slate-800'
              }`}
            >
              <span
                aria-hidden="true"
                className={`flex h-12 w-12 shrink-0 items-center justify-center text-white ${
                  key === 'xero'
                    ? 'rounded-full bg-sky-500 text-lg font-medium tracking-tighter'
                    : 'rounded-xl bg-indigo-600 text-sm font-bold tracking-tight'
                }`}
              >
                {key}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                <span className="min-w-0">
                  <span className="block text-lg font-semibold text-gray-900 dark:text-gray-100">{title}</span>
                  <span className="block break-words text-sm text-gray-600 dark:text-gray-300">
                    {service.description}
                  </span>
                </span>
                <span
                  className={`inline-flex shrink-0 items-center gap-2 text-sm font-medium ${
                    service.attention
                      ? 'text-amber-800 dark:text-amber-300'
                      : service.ready
                        ? 'text-emerald-700 dark:text-emerald-300'
                        : 'text-gray-600 dark:text-gray-300'
                  }`}
                >
                  <span className="h-2 w-2 shrink-0 rounded-full bg-current" />
                  {service.status}
                </span>
              </span>
              <ChevronRight
                aria-hidden="true"
                className={`h-5 w-5 shrink-0 ${selectedRow ? 'rotate-90 text-blue-600 dark:text-blue-300' : 'text-gray-400'}`}
              />
            </button>
          );
        })}
      </div>
      {xero.dirty && (
        <p role="status" className="text-sm font-medium text-amber-800 dark:text-amber-300">
          Save or cancel your Xero changes before refreshing.
        </p>
      )}
      {(['xero', 'stripe'] as const).map((key) => (
        <section key={key} hidden={selected !== key} id={key + '-settings'} aria-labelledby={key + '-title'}>
          <h3 id={key + '-title'} className="mb-3 text-lg font-semibold text-gray-900 dark:text-gray-100">
            {key === 'xero' ? 'Xero accounting' : 'Stripe payments'}
          </h3>
          {services[key].details}
        </section>
      ))}
    </div>
  );
}
