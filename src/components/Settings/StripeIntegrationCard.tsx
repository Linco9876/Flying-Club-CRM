import { portalMessage } from '../../utils/portalMessage';
import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CreditCard, ExternalLink, Loader2, RefreshCw, TestTube2, Unlink } from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../../lib/supabase';
import { getSupabaseFunctionErrorMessage } from '../../lib/supabaseFunctionErrors';
import { requestFinancialProviderRefresh } from '../../context/financialProviderState';

interface StripeIntegrationCardProps {
  canEdit: boolean;
}

interface StripeConnectStatus {
  connected: boolean;
  direct?: boolean;
  voucherCheckoutEnabled?: boolean;
  accountId: string | null;
  livemode: boolean;
  connectedAt: string | null;
  configured: boolean;
  hasClientId: boolean;
  stripeMode?: 'test' | 'live';
  allowTestModeXeroSync?: boolean;
  paymentsConfigured?: boolean;
}

export const StripeIntegrationCard: React.FC<StripeIntegrationCardProps> = ({ canEdit }) => {
  const [stripeStatus, setStripeStatus] = useState<StripeConnectStatus | null>(null);
  const [stripeLoading, setStripeLoading] = useState(true);
  const [stripeLoaded, setStripeLoaded] = useState(false);
  const [statusLoadError, setStatusLoadError] = useState<string | null>(null);
  const [verificationError, setVerificationError] = useState<string | null>(null);
  const [savingMode, setSavingMode] = useState(false);
  const [savingVoucherCheckout, setSavingVoucherCheckout] = useState(false);

  const loadStripeStatus = useCallback(async () => {
    setStripeLoading(true);
    setVerificationError(null);
    setStatusLoadError(null);
    try {
      const { data, error } = await supabase.functions.invoke<StripeConnectStatus>('stripe-connect', {
        body: { action: 'status' },
      });
      if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to load Stripe connection'));
      setStripeStatus(data ?? null);
      setStatusLoadError(null);
    } catch (error: any) {
      console.error('Error loading Stripe connection:', error);
      const message = portalMessage(error?.message || '', 'Refresh to check the Stripe connection.');
      setStripeStatus(null);
      setStatusLoadError(message);
      toast.error(message);
    } finally {
      setStripeLoading(false);
      setStripeLoaded(true);
    }
  }, []);

  useEffect(() => {
    loadStripeStatus();
  }, [loadStripeStatus]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const result = params.get('stripe_connect');
    if (!result) return;

    if (result === 'success') {
      toast.success('Checking the Stripe connection…');
      loadStripeStatus();
      requestFinancialProviderRefresh();
    } else {
      toast.error('Stripe could not be linked. Check your access to the club’s Stripe account and try again.');
    }

    params.delete('stripe_connect');
    params.delete('stripe_error');
    const cleanQuery = params.toString();
    window.history.replaceState({}, '', `${window.location.pathname}${cleanQuery ? `?${cleanQuery}` : ''}`);
  }, [loadStripeStatus]);

  const connectStripe = async () => {
    if (!canEdit) return;
    setStripeLoading(true);
    setVerificationError(null);
    try {
      if (stripeStatus?.direct) {
        const check = await supabase.functions.invoke<{ account?: { id: string; name: string } }>('stripe-connect', {
          body: { action: 'check-direct' },
        });
        if (check.error) throw new Error(await getSupabaseFunctionErrorMessage(check.error, 'Stripe could not verify the club account. Refresh and try again. If this continues, contact support.'));
        const account = check.data?.account;
        if (!account?.id) throw new Error('Stripe could not confirm the club account.');
        const clubName = account.name && account.name !== account.id ? account.name : 'the club’s Stripe account';
        if (!window.confirm(`Link ${clubName} (ending in ${account.id.slice(-4)})? Voucher sales will stay paused. No payment will be taken.`)) return;
        const link = await supabase.functions.invoke<StripeConnectStatus>('stripe-connect', {
          body: { action: 'connect-direct', expectedAccountId: account.id, confirm: true },
        });
        if (link.error) throw new Error(await getSupabaseFunctionErrorMessage(link.error, 'Stripe could not be linked.'));
        if (!link.data?.connected || link.data.accountId !== account.id) throw new Error('Refresh to check the saved Stripe account.');
        setStripeStatus(link.data);
        requestFinancialProviderRefresh();
        toast.success('Club Stripe account connected. Voucher checkout is paused.');
        return;
      }
      const { data, error } = await supabase.functions.invoke<{ url?: string; error?: string; callbackUrl?: string }>('stripe-connect', {
        body: { action: 'start' },
      });
      if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to start Stripe connection'));
      if (!data?.url) throw new Error('Stripe could not open the sign-in page.');
      window.location.href = data.url;
    } catch (error: any) {
      const message = portalMessage(error?.message || '', 'Stripe could not be linked. Refresh and try again. If this continues, contact support.');
      if (stripeStatus?.direct) setVerificationError(message);
      else toast.error(message);
    } finally {
      setStripeLoading(false);
    }
  };

  const disconnectStripe = async () => {
    if (!canEdit || !window.confirm('Disconnect Stripe? Online payments through this account will stop. Existing payment records will be kept.')) return;
    setStripeLoading(true);
    try {
      const { error } = await supabase.functions.invoke('stripe-connect', {
        body: { action: 'disconnect' },
      });
      if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to disconnect Stripe'));
      toast.success('Stripe disconnected');
      await loadStripeStatus();
      requestFinancialProviderRefresh();
    } catch (error: any) {
      console.error('Error disconnecting Stripe:', error);
      toast.error(error?.message || 'Failed to disconnect Stripe');
    } finally {
      setStripeLoading(false);
    }
  };

  const updateStripeMode = async (mode: 'test' | 'live') => {
    if (!canEdit || !stripeStatus || mode === stripeStatus.stripeMode) return;
    const confirmLiveSwitch = mode !== 'live' || window.confirm(
      'Switch to live mode? Enabled payment options can take real payments.'
    );
    if (!confirmLiveSwitch) return;

    setSavingMode(true);
    try {
      const { data, error } = await supabase.functions.invoke<StripeConnectStatus>('stripe-connect', {
        body: {
          action: 'set-mode',
          mode,
          confirmLiveSwitch,
          allowTestModeXeroSync: stripeStatus.allowTestModeXeroSync === true,
        },
      });
      if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to update Stripe mode'));
      setStripeStatus(data ?? null);
      requestFinancialProviderRefresh();
      toast.success(mode === 'test' ? 'Stripe Test Mode enabled' : 'Stripe Live Mode enabled');
    } catch (error: any) {
      console.error('Error updating Stripe mode:', error);
      toast.error(error?.message || 'Failed to update Stripe mode');
    } finally {
      setSavingMode(false);
    }
  };

  const updateTestXeroSync = async (allow: boolean) => {
    if (!canEdit || !stripeStatus) return;
    if (allow && !window.confirm('Test payments may create accounting entries in the connected Xero organisation. Only enable this for a separate test organisation. Continue?')) return;
    setSavingMode(true);
    try {
      const { data, error } = await supabase.functions.invoke<StripeConnectStatus>('stripe-connect', {
        body: {
          action: 'set-mode',
          mode: stripeStatus.stripeMode || 'live',
          confirmLiveSwitch: true,
          allowTestModeXeroSync: allow,
        },
      });
      if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to update Stripe test sync setting'));
      setStripeStatus(data ?? null);
      requestFinancialProviderRefresh();
      toast.success('Stripe/Xero test sync setting saved');
    } catch (error: any) {
      console.error('Error updating Stripe test Xero sync:', error);
      toast.error(error?.message || 'Failed to update Stripe test sync setting');
    } finally {
      setSavingMode(false);
    }
  };

  const setVoucherCheckout = async (enabled: boolean) => {
    if (!canEdit || !stripeStatus) return;
    if (enabled && stripeStatus.stripeMode === 'live' && !window.confirm('Open live voucher checkout so customers can pay the club for trial flight vouchers?')) return;

    setSavingVoucherCheckout(true);
    try {
      const { data, error } = await supabase.functions.invoke<StripeConnectStatus>('stripe-connect', {
        body: {
          action: 'set-voucher-checkout',
          enabled,
          expectedAccountId: stripeStatus.accountId,
          expectedMode: stripeStatus.stripeMode,
        },
      });
      if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to save voucher checkout'));
      setStripeStatus(data ?? null);
      requestFinancialProviderRefresh();
      toast.success(enabled ? 'Voucher checkout enabled' : 'Voucher checkout paused');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to save voucher checkout');
    } finally {
      setSavingVoucherCheckout(false);
    }
  };

  const connected = Boolean(stripeStatus?.connected);
  const configured = Boolean(stripeStatus?.configured);
  const stripeMode = stripeStatus?.stripeMode || 'test';
  const direct = stripeStatus?.direct || (!connected && stripeMode === 'live' && !stripeStatus?.hasClientId);
  const activeModeMissing = Boolean(connected && !stripeStatus?.paymentsConfigured);
  const statusLabel = statusLoadError ? 'Status unavailable'
    : activeModeMissing ? 'Payments unavailable'
    : connected ? 'Stripe is connected'
    : configured ? 'Ready to connect' : 'Unavailable';
  const statusDetail = statusLoadError ? 'Refresh to check the connection before making changes.'
    : activeModeMissing ? 'The account is linked, but payments are unavailable. Contact support before accepting payments.'
    : connected ? 'Manage member payment options in Billing & Rates. Voucher sales are controlled here.'
    : !configured ? 'Stripe is unavailable. Contact support if you need to accept online payments.'
    : !canEdit ? 'A club administrator can connect Stripe.'
    : direct ? 'Confirm the club account to link Stripe. Voucher sales will stay paused.'
    : 'Choose the club account in Stripe. Connecting it won’t turn on billing.';

  if (!stripeLoaded) {
    return (
      <section className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="flex items-center gap-3 p-5 text-gray-600">
          <Loader2 className="h-5 w-5 animate-spin text-blue-600" />
          <div>
            <h3 className="text-lg font-semibold text-gray-900">Stripe payments</h3>
            <p className="text-sm text-gray-500">Loading integration status...</p>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
      <div className="p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-4">
            <div className={`flex h-12 w-12 flex-none items-center justify-center rounded-xl ${statusLoadError || activeModeMissing ? 'bg-rose-100 text-rose-700' : connected ? 'bg-green-100 text-green-700' : 'bg-blue-100 text-blue-700'}`}>
              <CreditCard className="h-6 w-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-lg font-semibold text-gray-900">Stripe payments</h3>
                <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${statusLoadError || activeModeMissing ? 'bg-rose-100 text-rose-800' : connected ? 'bg-green-100 text-green-800' : configured ? 'bg-blue-100 text-blue-800' : 'bg-amber-100 text-amber-800'}`}>
                  {statusLabel}
                </span>
              </div>
              <p className="mt-1 max-w-2xl text-sm text-gray-600">{statusDetail}</p>
              {connected && stripeStatus?.connectedAt && (
                <p className="mt-2 text-xs text-gray-500">
                  Connected {new Date(stripeStatus.connectedAt).toLocaleDateString('en-AU')}
                  {stripeStatus.accountId && ` · Account ending in ${stripeStatus.accountId.slice(-4)}`}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {connected ? (
              canEdit && (
                <button
                  type="button"
                  onClick={disconnectStripe}
                  disabled={stripeLoading || savingMode || savingVoucherCheckout}
                  className="inline-flex items-center gap-2 rounded-md border border-red-200 bg-white px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-60"
                >
                  <Unlink className="h-4 w-4" />
                  Disconnect
                </button>
              )
            ) : (
              canEdit && (
                <button
                  type="button"
                  onClick={connectStripe}
                  disabled={stripeLoading || savingMode || Boolean(statusLoadError) || !configured}
                  className="inline-flex items-center gap-2 rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {stripeLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ExternalLink className="h-4 w-4" />}
                  {direct ? 'Verify and connect Stripe' : 'Connect Stripe'}
                </button>
              )
            )}
          </div>
        </div>

        {(statusLoadError || verificationError) && (
          <div role="alert" className="mt-4 flex gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-100">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 break-words">{statusLoadError || verificationError}</span>
          </div>
        )}

        {connected && stripeStatus && (
          <div className="mt-5 rounded-xl border border-gray-200 bg-gray-50 p-4">
            <label className="flex items-start gap-3">
              <input
                type="checkbox"
                checked={stripeStatus.voucherCheckoutEnabled === true}
                disabled={!canEdit || savingVoucherCheckout || stripeLoading || savingMode ||
                  (!stripeStatus.voucherCheckoutEnabled && !stripeStatus.paymentsConfigured)}
                onChange={event => void setVoucherCheckout(event.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-gray-300 text-blue-600 disabled:opacity-50"
              />
              <span>
                <span className="block text-sm font-semibold text-gray-900">Enable voucher checkout</span>
                <span className="mt-1 block text-xs text-gray-600">
                  {!stripeStatus.voucherCheckoutEnabled ? 'Online voucher sales are paused. Staff can still issue vouchers manually.'
                    : activeModeMissing ? 'Online voucher payments are currently unavailable.'
                    : stripeMode === 'test' ? 'Voucher checkout is in test mode. No money changes hands.'
                    : 'Customers can pay online for eligible trial flight vouchers.'}
                </span>
              </span>
            </label>
          </div>
        )}

        {!statusLoadError && <div className={`mt-5 rounded-xl border p-4 ${stripeMode === 'test' ? 'border-amber-200 bg-amber-50' : 'border-gray-200 bg-gray-50'}`}>
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <p className="flex items-center gap-2 text-sm font-semibold text-gray-900">
                <TestTube2 className={`h-4 w-4 ${stripeMode === 'test' ? 'text-amber-700' : 'text-gray-600'}`} />
                Stripe mode
              </p>
              <p className="mt-1 text-sm text-gray-600">
                {stripeMode === 'test'
                  ? 'Test mode is on. No money changes hands.'
                  : 'Live mode is selected. Enabled payment options can take real payments.'}
              </p>
            </div>
            {canEdit && !(connected && direct) && (
              <div className="inline-flex rounded-lg border border-gray-200 bg-white p-1 shadow-sm">
                <button
                  type="button"
                  onClick={() => updateStripeMode('test')}
                  disabled={savingMode || savingVoucherCheckout || stripeLoading}
                  className={`rounded-md px-3 py-2 text-sm font-semibold ${stripeMode === 'test' ? 'bg-amber-100 text-amber-900' : 'text-gray-600 hover:bg-gray-50'} disabled:opacity-60`}
                >
                  Test mode
                </button>
                <button
                  type="button"
                  onClick={() => updateStripeMode('live')}
                  disabled={savingMode || savingVoucherCheckout || stripeLoading}
                  className={`rounded-md px-3 py-2 text-sm font-semibold ${stripeMode === 'live' ? 'bg-blue-100 text-blue-900' : 'text-gray-600 hover:bg-gray-50'} disabled:opacity-60`}
                >
                  Live mode
                </button>
              </div>
            )}
          </div>

          {stripeMode === 'test' && (
            <label className="mt-4 flex items-start gap-3 rounded-lg border border-amber-200 bg-white/80 p-3 text-sm text-gray-700">
              <input
                type="checkbox"
                checked={stripeStatus?.allowTestModeXeroSync === true}
                onChange={(event) => updateTestXeroSync(event.target.checked)}
                disabled={!canEdit || savingMode}
                className="mt-1 h-4 w-4 rounded border-gray-300 text-blue-600"
              />
              <span>
                <span className="block font-semibold text-gray-900">Allow test payments to sync into Xero</span>
                Test payments can create accounting entries. Only use this with a separate test organisation.
              </span>
            </label>
          )}
        </div>}

        <div className="mt-4 flex justify-end">
          <button
            type="button"
            onClick={loadStripeStatus}
            disabled={stripeLoading || savingMode || savingVoucherCheckout}
            className="inline-flex items-center gap-2 rounded-md border border-gray-200 bg-white px-3 py-2 text-xs font-medium text-gray-600 hover:bg-gray-50 disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${stripeLoading ? 'animate-spin' : ''}`} />
            Refresh status
          </button>
        </div>
      </div>
    </section>
  );
};
