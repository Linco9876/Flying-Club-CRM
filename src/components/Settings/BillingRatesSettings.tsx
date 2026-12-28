import { PortalSectionLoader } from '../Layout/PortalSectionLoader';
import { BillingActionControl } from '../Billing/BillingActionControl';
import { PrivateAircraftSettings } from './PrivateAircraftSettings';
import { SearchableSelect } from '../common/SearchableSelect';
import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, CreditCard, DollarSign, GripVertical, Link2, Loader2, Lock, Plus, Trash2, Users } from 'lucide-react';
import { useBillingSettings, FlightType, PaymentMethod } from '../../hooks/useBillingSettings';
import { useGroundSessionDescriptions } from '../../hooks/useGroundSessionDescriptions';
import { useAircraft } from '../../hooks/useAircraft';
import { GroundSessionDescriptionOption, UserRole } from '../../types';
import { supabase } from '../../lib/supabase';
import { getSupabaseFunctionErrorMessage } from '../../lib/supabaseFunctionErrors';
import { readXeroReference } from '../../lib/xeroReadCache';
import { TAX_INCLUSIVE_NOTICE } from '../../utils/pricingPolicy';
import toast from 'react-hot-toast';
import { useFinancialProviders } from '../../context/financialProviderState';
import { isPaymentMethodAvailable, paymentMethodUnavailableReason } from '../../utils/paymentMethodAvailability';
import { getBillingSettingsValidationError } from '../../utils/billingSettingsRules';
import { SettingsLoadError } from './SettingsLoadError';

interface BillingRatesSettingsProps {
  canEdit: boolean;
  onFormChange: () => void;
}

type XeroIncomeAccount = { code: string; name: string; status: string; type: string };
type XeroAccountChoices = { defaultCode?: string; incomeAccounts: XeroIncomeAccount[] };

const allRoles: UserRole[] = ['admin', 'instructor', 'pilot', 'student'];
const inputClass = 'w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-50';

const newId = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const isPersistedId = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

export const BillingRatesSettings: React.FC<BillingRatesSettingsProps> = ({ canEdit, onFormChange }) => {
  const { flightTypes, paymentMethods, loading, error, refetch } = useBillingSettings();
  const {
    options: groundSessionDescriptionOptions,
    loading: groundDescriptionsLoading,
    error: groundDescriptionsError,
    refetch: refetchGroundDescriptions,
  } = useGroundSessionDescriptions();
  const { aircraft } = useAircraft({ includePrivateOption: true });
  const [draftFlightTypes, setDraftFlightTypes] = useState<FlightType[]>([]);
  const [draftPaymentMethods, setDraftPaymentMethods] = useState<PaymentMethod[]>([]);
  const {
    capabilities,
    loading: providersLoading,
    error: providersError,
    refresh: refreshProviders,
  } = useFinancialProviders();
  const xeroLinked = capabilities.xero.connected;
  const [xeroAccountChoices, setXeroAccountChoices] = useState<XeroAccountChoices | null>(null);
  const [xeroItemSyncingId, setXeroItemSyncingId] = useState<string | null>(null);
  const [draftGroundSessionDescriptions, setDraftGroundSessionDescriptions] = useState<GroundSessionDescriptionOption[]>([]);

  useEffect(() => {
    if (providersLoading) return;
    let current = true;
    void Promise.allSettled([
      supabase.functions.invoke<{ syncSettings?: { revenue_account_code?: string | null } }>('xero-connect', {
        body: { action: 'status' },
      }),
      xeroLinked ? readXeroReference<{ accounts?: XeroIncomeAccount[] }>('list-accounts') : Promise.resolve({ accounts: [] }),
    ]).then(([status, chart]) => {
      if (!current) return;
      const defaultCode = status.status === 'fulfilled' && !status.value.error
        ? status.value.data?.syncSettings?.revenue_account_code?.trim() ?? ''
        : undefined;
      const accounts = chart.status === 'fulfilled' ? chart.value.accounts ?? [] : [];
      const incomeAccounts = accounts.filter(account =>
        account.code && account.status === 'ACTIVE' && ['REVENUE', 'SALES', 'OTHERINCOME'].includes(account.type),
      );
      setXeroAccountChoices({ defaultCode, incomeAccounts });
    });
    return () => { current = false; };
  }, [providersLoading, xeroLinked]);

  useEffect(() => {
    setDraftFlightTypes(flightTypes);
  }, [flightTypes]);

  useEffect(() => {
    setDraftPaymentMethods(paymentMethods);
  }, [paymentMethods]);

  useEffect(() => {
    setDraftGroundSessionDescriptions(
      groundSessionDescriptionOptions
        .filter(option => option.active)
        .map(option => ({ ...option, rates: option.rates.map(rate => ({ ...rate })) }))
    );
  }, [groundSessionDescriptionOptions]);

  useEffect(() => {
    (window as any).__billingSettingsSave = async () => {
      if (providersError) throw new Error('Financial provider status must load successfully before billing settings can be changed.');
      const validationError = getBillingSettingsValidationError(draftFlightTypes, draftPaymentMethods);
      if (validationError) {
        toast.error(validationError);
        throw new Error(validationError);
      }
      const invalidEnabledGroundRate = draftGroundSessionDescriptions
        .filter(description => description.pricingMode === 'flight_type_hourly')
        .flatMap(description => description.rates.map(rate => ({ description, rate })))
        .find(({ rate }) => rate.enabled && Number(rate.hourlyRate || 0) <= 0);
      if (invalidEnabledGroundRate) {
        const paymentTypeName = draftFlightTypes.find(
          type => type.id === invalidEnabledGroundRate.rate.flightTypeId,
        )?.name || 'the selected Payment Type';
        const message = `Enter an hourly price greater than $0 for ${invalidEnabledGroundRate.description.name} – ${paymentTypeName}.`;
        toast.error(message);
        throw new Error(message);
      }
      const hourlyDescriptionWithoutRates = draftGroundSessionDescriptions.find(description =>
        description.pricingMode === 'flight_type_hourly'
        && !description.rates.some(rate => rate.enabled && Number(rate.hourlyRate || 0) > 0)
      );
      if (hourlyDescriptionWithoutRates) {
        const message = `Enable at least one Payment Type rate for ${hourlyDescriptionWithoutRates.name}.`;
        toast.error(message);
        throw new Error(message);
      }
      const { error: saveError } = await supabase.rpc('save_billing_configuration', {
        p_payment_methods: draftPaymentMethods,
        p_flight_types: draftFlightTypes,
        p_ground_options: draftGroundSessionDescriptions,
      });
      if (saveError) {
        const message = await getSupabaseFunctionErrorMessage(saveError, 'Failed to save billing settings');
        toast.error(message);
        throw new Error(message);
      }
      await Promise.all([refetch(), refetchGroundDescriptions()]);
      toast.success('Billing settings saved');
    };
    (window as any).__billingSettingsCancel = () => {
      setDraftFlightTypes(flightTypes);
      setDraftPaymentMethods(paymentMethods);
      setDraftGroundSessionDescriptions(
        groundSessionDescriptionOptions
          .filter(option => option.active)
          .map(option => ({ ...option, rates: option.rates.map(rate => ({ ...rate })) }))
      );
    };
    return () => {
      delete (window as any).__billingSettingsSave;
      delete (window as any).__billingSettingsCancel;
    };
  }, [draftFlightTypes, draftPaymentMethods, draftGroundSessionDescriptions, flightTypes, groundSessionDescriptionOptions, paymentMethods, providersError, refetch, refetchGroundDescriptions]);

  const updateFlightType = (id: string, updates: Partial<FlightType>) => {
    setDraftFlightTypes(current => current.map(type => type.id === id ? { ...type, ...updates } : type));
    onFormChange();
  };

  const updatePaymentMethod = (id: string, updates: Partial<PaymentMethod>) => {
    const method = draftPaymentMethods.find(item => item.id === id);
    if (
      method?.systemKey === 'stripe_card' &&
      !stripeConnected &&
      (updates.active === true || updates.allowAccountTopup === true)
    ) {
      toast.error('Connect Stripe in Settings > Integrations before enabling Stripe payments.');
      return;
    }
    if (
      method?.systemKey === 'pilot_account' &&
      !xeroConnected &&
      updates.active === true
    ) {
      toast.error('Connect Xero in Settings > Integrations before enabling Pilot Account.');
      return;
    }
    setDraftPaymentMethods(current => current.map(method => method.id === id ? { ...method, ...updates } : method));
    onFormChange();
  };

  const moveFlightType = (id: string, direction: -1 | 1) => {
    setDraftFlightTypes(current => {
      const index = current.findIndex(type => type.id === id);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next.map((type, order) => ({ ...type, displayOrder: order + 1 }));
    });
    onFormChange();
  };

  const addFlightType = () => {
    setDraftFlightTypes(current => [
      ...current,
      {
        id: newId('flight-type'),
        name: 'New Payment Type',
        description: '',
        active: true,
        allowedRoles: ['student', 'pilot', 'instructor', 'admin'],
        displayOrder: current.length + 1,
        forcedPaymentMethodId: null,
        groundSessionEnabled: false,
        groundSessionHourlyRate: 0,
        xeroItemCode: null,
        xeroAccountCode: null,
      },
    ]);
    onFormChange();
  };

  const updateGroundSessionDescription = (index: number, updates: Partial<GroundSessionDescriptionOption>) => {
    setDraftGroundSessionDescriptions(current => current.map((item, itemIndex) => itemIndex === index ? { ...item, ...updates } : item));
    onFormChange();
  };

  const updateGroundSessionRate = (
    descriptionIndex: number,
    flightTypeId: string,
    updates: { enabled?: boolean; hourlyRate?: number },
  ) => {
    setDraftGroundSessionDescriptions(current => current.map((description, index) => {
      if (index !== descriptionIndex) return description;
      const existingRate = description.rates.find(rate => rate.flightTypeId === flightTypeId);
      const nextRate = {
        id: existingRate?.id,
        descriptionOptionId: description.id,
        flightTypeId,
        enabled: existingRate?.enabled ?? false,
        hourlyRate: existingRate?.hourlyRate ?? 0,
        ...updates,
      };
      return {
        ...description,
        rates: existingRate
          ? description.rates.map(rate => rate.flightTypeId === flightTypeId ? nextRate : rate)
          : [...description.rates, nextRate],
      };
    }));
    onFormChange();
  };

  const addGroundSessionDescription = () => {
    setDraftGroundSessionDescriptions(current => [
      ...current,
      {
        id: newId('ground-description'),
        name: 'New description',
        requiresTrainingRecord: true,
        description: '',
        active: true,
        displayOrder: current.length + 1,
        pricingMode: 'flight_type_hourly',
        fixedRate: 0,
        flightTypeId: null,
        rates: draftFlightTypes
          .filter(type => type.active)
          .map(type => ({
            descriptionOptionId: '',
            flightTypeId: type.id,
            enabled: false,
            hourlyRate: 0,
          })),
      },
    ]);
    onFormChange();
  };

  const removeGroundSessionDescription = (index: number) => {
    setDraftGroundSessionDescriptions(current => current.filter((_, itemIndex) => itemIndex !== index));
    onFormChange();
  };

  const addPaymentMethod = () => {
    setDraftPaymentMethods(current => [
      ...current,
      {
        id: newId('payment-method'),
        name: 'New Payment Method',
        description: '',
        active: true,
        displayOrder: current.length + 1,
        allowAccountTopup: true,
        isSystem: false,
        systemKey: null,
      },
    ]);
    onFormChange();
  };

  const removeFlightType = (id: string) => {
    setDraftFlightTypes(current => current.map(type => type.id === id ? { ...type, active: false } : type));
    onFormChange();
  };

  const removePaymentMethod = (id: string) => {
    setDraftPaymentMethods(current => current.map(method => method.id === id ? { ...method, active: false } : method));
    setDraftFlightTypes(current => current.map(type =>
      type.forcedPaymentMethodId === id ? { ...type, forcedPaymentMethodId: null } : type
    ));
    onFormChange();
  };

  const visiblePaymentMethods = draftPaymentMethods.filter(method => {
    if (method.systemKey === 'pilot_account') return method.active;
    return method.active || method.isSystem;
  });
  const activePaymentMethods = draftPaymentMethods.filter(method => method.active);
  const activeFlightTypes = draftFlightTypes.filter(type => type.active);
  const stripeMethod = draftPaymentMethods.find(method => method.systemKey === 'stripe_card');
  const pilotAccountMethod = draftPaymentMethods.find(method => method.systemKey === 'pilot_account');
  const stripeConnected = capabilities.stripe.connected && capabilities.billingActionsEnabled;
  const xeroConnected = capabilities.xero.accountingAvailable;
  const stripeLoading = providersLoading;
  const xeroLoading = providersLoading;
  const incomeAccounts = xeroAccountChoices?.incomeAccounts ?? [];
  const defaultAccountCode = xeroAccountChoices?.defaultCode;
  const defaultAccountName = incomeAccounts.find(account => account.code === defaultAccountCode)?.name;
  const defaultAccountLabel = [defaultAccountCode, defaultAccountName].filter(Boolean).join(' ');
  const defaultChoiceLabel = `Use default · ${defaultAccountLabel || (
    xeroAccountChoices === null ? 'loading account…' : defaultAccountCode === '' ? 'no account configured' : 'account unavailable'
  )}`;

  const ensureFlightTypeXeroItem = async (type: FlightType) => {
    if (!canEdit || !xeroConnected) return;

    const code = (type.xeroItemCode || '').trim().toUpperCase();
    if (!code) {
      toast.error('Enter an Accounting Item code first.');
      return;
    }

    setXeroItemSyncingId(type.id);
    try {
      const { data, error } = await supabase.functions.invoke<{ created?: boolean; item?: { code?: string | null } }>('xero-sync', {
        body: {
          action: 'ensure-flight-type-item',
          flightTypeId: type.id,
          code,
          name: type.name,
          description: type.description || '',
          accountCode: type.xeroAccountCode || '',
        },
      });
      if (error) throw error;
      updateFlightType(type.id, { xeroItemCode: data?.item?.code || code });
      toast.success(data?.created ? 'Created the Xero sales item for this payment type' : 'Linked this payment type to the existing Xero sales item');
    } catch (error: any) {
      console.error('Failed to link payment type item in Xero:', error);
      toast.error(await getSupabaseFunctionErrorMessage(error, 'Failed to create or link the Xero sales item'));
    } finally {
      setXeroItemSyncingId(null);
    }
  };

  const rateSummary = useMemo(() => {
    return aircraft.flatMap(item => (item.rates || []).map(rate => ({
      aircraft: item.registration,
      flightType: draftFlightTypes.find(type => type.id === rate.flightTypeId)?.name || rate.flightTypeName || 'Unknown',
      chargeType: rate.chargeType,
      soloRate: rate.soloRate,
      dualRate: rate.dualRate,
      surcharge: rate.flatSurcharge,
    })));
  }, [aircraft, draftFlightTypes]);

  if (loading || providersLoading || groundDescriptionsLoading) return <PortalSectionLoader message="Loading rates and payment methods" compact />;
  if (error) return <SettingsLoadError section="Billing & Rates" error={error} onRetry={refetch} />;
  if (groundDescriptionsError) {
    return (
      <SettingsLoadError
        section="Billing & Rates"
        error={groundDescriptionsError}
        onRetry={async () => {
          await Promise.all([refetch(), refetchGroundDescriptions(), refreshProviders()]);
        }}
      />
    );
  }
  if (providersError) {
    return (
      <SettingsLoadError
        section="Billing & Rates"
        error={providersError}
        onRetry={async () => {
          await Promise.all([refetch(), refreshProviders()]);
        }}
      />
    );
  }

  return (
    <div className="p-6 space-y-8">
      <BillingActionControl canEdit={canEdit} />
      <div>
        <h2 className="text-xl font-semibold text-gray-900 mb-2 flex items-center">
          <DollarSign className="h-5 w-5 mr-2" />
          Billing & Rates
        </h2>
        <p className="text-gray-600">Configure payment types, payment methods and the rate rules used when flights or ground sessions are logged.</p>
      </div>

      <PrivateAircraftSettings canEdit={canEdit} />

      <div className="flex gap-3 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-950">
        <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-blue-700" aria-hidden="true" />
        <div>
          <p className="font-semibold">GST-inclusive pricing</p>
          <p className="mt-0.5 text-blue-800">{TAX_INCLUSIVE_NOTICE}</p>
        </div>
      </div>

      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-lg font-medium text-gray-900 flex items-center">
              <CreditCard className="h-5 w-5 mr-2 text-blue-600" />
              Payment Methods
            </h3>
            <p className="text-sm text-gray-500 mt-1">Control where each payment method appears for flight charges and account top-ups.</p>
          </div>
          {canEdit && (
            <button onClick={addPaymentMethod} className="flex items-center gap-2 px-3 py-2 text-sm bg-blue-600 text-white rounded-md hover:bg-blue-700">
              <Plus className="h-4 w-4" />
              Add Method
            </button>
          )}
        </div>

        <div className="space-y-3">
          {visiblePaymentMethods.map(method => {
            const isStripeMethod = method.systemKey === 'stripe_card';
            const isPilotAccountMethod = method.systemKey === 'pilot_account';
            const methodCanEdit = canEdit && !method.isSystem;
            return (
            <div key={method.id} className="rounded-lg border border-gray-200 bg-gray-50 p-4">
              <div className="grid grid-cols-1 md:grid-cols-[1.2fr_2fr_auto] gap-3 items-start">
                <div>
                  <input
                    value={method.name}
                    onChange={event => updatePaymentMethod(method.id, { name: event.target.value })}
                    disabled={!methodCanEdit}
                    className={inputClass}
                    placeholder="Payment method"
                  />
                  {method.isSystem && (
                    <p className="mt-1 flex items-center gap-1.5 text-xs font-medium text-gray-500">
                      <Lock className="h-3.5 w-3.5" />
                      System method
                    </p>
                  )}
                </div>
                <input
                  value={method.description}
                  onChange={event => updatePaymentMethod(method.id, { description: event.target.value })}
                  disabled={!canEdit || isPilotAccountMethod}
                  className={inputClass}
                  placeholder="Description shown to staff"
                />
                {canEdit && !method.isSystem && (
                  <button
                    onClick={() => removePaymentMethod(method.id)}
                    className="p-2 text-red-600 hover:bg-red-50 rounded-md"
                    title="Deactivate payment method"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
                {method.isSystem && (
                  <span className={`inline-flex items-center justify-center rounded-md px-3 py-2 text-xs font-semibold ${
                    method.active
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-gray-200 text-gray-700'
                  }`}>
                    {method.active ? 'Active' : 'Off'}
                  </span>
                )}
              </div>
              {!isPilotAccountMethod && <label className="mt-3 block text-sm font-medium text-gray-700">Xero receipt account code or ID
                <input value={method.xeroAccountReference || ''} onChange={event => updatePaymentMethod(method.id, {xeroAccountReference:event.target.value})} disabled={!canEdit} className={`${inputClass} mt-1`} placeholder="Account code or Xero Account ID" />
                <span className="mt-1 block text-xs font-normal text-gray-500">Use the bank or clearing account where this method receives money. Account IDs support accounts without a code. The account is checked against Xero before posting; saving does not enable billing.</span>
              </label>}
              <div className="mt-3 flex flex-wrap gap-2">
                {isStripeMethod && (
                  <label className={`flex items-center gap-2 rounded-md border px-3 py-2 text-xs font-medium ${
                    method.active
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-gray-300 bg-white text-gray-700'
                  }`}>
                    <input
                      type="checkbox"
                      checked={method.active}
                      disabled={!canEdit || !stripeConnected}
                      onChange={event => updatePaymentMethod(method.id, { active: event.target.checked })}
                      className="h-3.5 w-3.5 rounded border-gray-300 text-blue-600 focus:ring-blue-500 disabled:opacity-50"
                    />
                    Allow Stripe for flight charges
                  </label>
                )}
                {!isPilotAccountMethod && (
                  <label className="flex items-center gap-2 rounded-md border border-gray-300 bg-white px-3 py-2 text-xs font-medium text-gray-700">
                    <input
                      type="checkbox"
                      checked={method.allowAccountTopup !== false}
                      disabled={!canEdit || (isStripeMethod && !stripeConnected)}
                      onChange={event => updatePaymentMethod(method.id, { allowAccountTopup: event.target.checked })}
                      className="h-3.5 w-3.5 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                    />
                    Allow for pilot account top-ups
                  </label>
                )}
                {isStripeMethod && (
                  <span className={`rounded-md px-3 py-2 text-xs font-medium ${
                    stripeLoading
                      ? 'bg-blue-50 text-blue-700'
                      : stripeConnected
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-amber-50 text-amber-800'
                  }`}>
                    {stripeLoading
                      ? 'Checking Stripe connection...'
                      : stripeConnected
                        ? `Stripe connected · ${capabilities.stripe.mode} mode`
                        : 'Connect Stripe in Integrations first'}
                  </span>
                )}
                {isPilotAccountMethod && (
                  <span className={`rounded-md px-3 py-2 text-xs font-medium ${
                    xeroLoading
                      ? 'bg-blue-50 text-blue-700'
                      : xeroConnected
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-amber-50 text-amber-800'
                  }`}>
                    {xeroLoading
                      ? 'Checking Xero connection...'
                      : xeroConnected
                        ? 'Available because Xero is connected'
                        : 'Hidden until Xero is connected'}
                  </span>
                )}
              </div>
            </div>
          );
          })}
          {!stripeMethod && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              Stripe payment method has not been added to this database yet. Run the latest migration, then refresh this page.
            </div>
          )}
          {!pilotAccountMethod && (
            <div className="rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900">
              Pilot Account will appear automatically once the latest migration is applied and Xero is connected.
            </div>
          )}
        </div>
      </section>

      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-lg font-medium text-gray-900 flex items-center">
              <Users className="h-5 w-5 mr-2 text-blue-600" />
              Payment Types
            </h3>
            <p className="text-sm text-gray-500 mt-1">Payment types control booking choices, payment-method rules, aircraft rates and Xero revenue coding.</p>
          </div>
          {canEdit && (
            <button onClick={addFlightType} className="flex items-center gap-2 px-3 py-2 text-sm bg-blue-600 text-white rounded-md hover:bg-blue-700">
              <Plus className="h-4 w-4" />
              Add Payment Type
            </button>
          )}
        </div>

        <div className="space-y-3">
          {activeFlightTypes.map((type, index) => (
            <div key={type.id} className="rounded-lg border border-gray-200 bg-gray-50 p-4 space-y-4">
              <div className="grid grid-cols-1 xl:grid-cols-[auto_1fr_1.2fr_1fr_auto] gap-3 items-start">
                <div className="flex items-center gap-1 pt-2 text-gray-400">
                  <GripVertical className="h-4 w-4" />
                  <div className="flex flex-col">
                    <button disabled={!canEdit || index === 0} onClick={() => moveFlightType(type.id, -1)} className="text-xs disabled:opacity-30">Up</button>
                    <button disabled={!canEdit || index === activeFlightTypes.length - 1} onClick={() => moveFlightType(type.id, 1)} className="text-xs disabled:opacity-30">Down</button>
                  </div>
                </div>
                <input
                  value={type.name}
                  onChange={event => updateFlightType(type.id, { name: event.target.value })}
                  disabled={!canEdit}
                  className={inputClass}
                  placeholder="Payment type"
                />
                <input
                  value={type.description}
                  onChange={event => updateFlightType(type.id, { description: event.target.value })}
                  disabled={!canEdit}
                  className={inputClass}
                  placeholder="Description"
                />
                <SearchableSelect
                  value={type.forcedPaymentMethodId ?? ''}
                  onChange={event => updateFlightType(type.id, { forcedPaymentMethodId: event.target.value || null })}
                  disabled={!canEdit}
                  className={inputClass}
                >
                  <option value="">No forced method</option>
                  {activePaymentMethods.map(method => {
                    const unavailableReason = paymentMethodUnavailableReason(method, capabilities);
                    const isCurrentSelection = type.forcedPaymentMethodId === method.id;
                    return (
                      <option
                        key={method.id}
                        value={method.id}
                        disabled={!isCurrentSelection && !isPaymentMethodAvailable(method, capabilities)}
                      >
                        {method.name}{unavailableReason ? ` (${unavailableReason.replace(/\.$/, '')})` : ''}
                      </option>
                    );
                  })}
                </SearchableSelect>
                {canEdit && (
                  <button
                    onClick={() => removeFlightType(type.id)}
                    className="p-2 text-red-600 hover:bg-red-50 rounded-md"
                    title="Deactivate payment type"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)_auto_auto] xl:items-start">
                <div>
                  <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-500">
                    Accounting Item code
                  </label>
                  <input
                    value={type.xeroItemCode ?? ''}
                    onChange={event => updateFlightType(type.id, { xeroItemCode: event.target.value.toUpperCase() })}
                    disabled={!canEdit}
                    className={inputClass}
                    placeholder={xeroConnected ? 'Example: DUAL_FLIGHT' : 'Connect Xero to use item codes'}
                  />
                  <p className="mt-1 text-xs text-gray-500">
                    If set, Xero invoices for this payment type will use this sales item code.
                  </p>
                </div>
                <div>
                  <label htmlFor={`payment-type-${type.id}-xero-account`} className="mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-500">
                    Xero income account
                  </label>
                  <SearchableSelect
                    id={`payment-type-${type.id}-xero-account`}
                    aria-label={`Xero income account for ${type.name}`}
                    value={type.xeroAccountCode?.trim() || ''}
                    onChange={event => updateFlightType(type.id, { xeroAccountCode: event.target.value || null })}
                    disabled={!canEdit}
                    className={inputClass}
                  >
                    <option value="" data-search-terms={`default|${defaultAccountLabel}`}>{defaultChoiceLabel}</option>
                    {type.xeroAccountCode?.trim() && !incomeAccounts.some(account => account.code === type.xeroAccountCode?.trim()) && (
                      <option value={type.xeroAccountCode.trim()}>{type.xeroAccountCode.trim()} · saved code</option>
                    )}
                    {incomeAccounts.map(account => (
                      <option key={account.code} value={account.code}>{account.code} · {account.name}</option>
                    ))}
                  </SearchableSelect>
                  {canEdit && xeroAccountChoices && incomeAccounts.length === 0 && (
                    <input
                      aria-label={`Manual Xero income account code for ${type.name}`}
                      value={type.xeroAccountCode ?? ''}
                      onChange={event => updateFlightType(type.id, { xeroAccountCode: event.target.value.toUpperCase() || null })}
                      className={`${inputClass} mt-2`}
                      placeholder="Enter account code manually"
                    />
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void ensureFlightTypeXeroItem(type)}
                  disabled={!canEdit || !xeroConnected || !isPersistedId(type.id) || xeroItemSyncingId === type.id || !(type.xeroItemCode || '').trim()}
                  title={!isPersistedId(type.id) ? 'Save this Payment Type before creating its Xero item' : undefined}
                  className="inline-flex items-center justify-center gap-2 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm font-medium text-blue-700 hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {xeroItemSyncingId === type.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Link2 className="h-4 w-4" />}
                  Create / link in Xero
                </button>
                <div className="flex items-center gap-2 rounded-md border border-gray-200 bg-white px-3 py-2 text-xs font-medium text-gray-600">
                  {(type.xeroItemCode || '').trim() ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <Lock className="h-4 w-4 text-gray-400" />}
                  {(type.xeroItemCode || '').trim() ? 'Invoice item ready' : 'No item code set'}
                </div>
              </div>

              <div>
                <p className="text-xs font-medium text-gray-500 mb-2 uppercase tracking-wide">Allowed roles</p>
                <div className="flex flex-wrap gap-2">
                  {allRoles.map(role => (
                    <label key={role} className="flex items-center gap-1.5 rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-xs text-gray-700 capitalize">
                      <input
                        type="checkbox"
                        checked={type.allowedRoles.includes(role)}
                        disabled={!canEdit}
                        onChange={() => {
                          const roles = type.allowedRoles.includes(role)
                            ? type.allowedRoles.filter(item => item !== role)
                            : [...type.allowedRoles, role];
                          updateFlightType(type.id, { allowedRoles: roles });
                        }}
                        className="h-3.5 w-3.5 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                      />
                      {role}
                    </label>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h3 className="text-lg font-medium text-gray-900">Ground Session Types & Rates</h3>
            <p className="text-sm text-gray-500 mt-1">Set a separate GST-inclusive hourly rate for each Ground Session Type and Payment Type combination.</p>
          </div>
          {canEdit && (
            <button onClick={addGroundSessionDescription} className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-sm text-white hover:bg-blue-700">
              <Plus className="h-4 w-4" />
              Add Description
            </button>
          )}
        </div>

        <div className="space-y-2">
          {draftGroundSessionDescriptions.map((description, index) => (
            <div key={description.id || `ground-description-${index}`} className="space-y-2.5 rounded-lg border border-gray-200 bg-gray-50 p-3">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(200px,1fr)_160px_180px_auto] lg:items-end">
                <label className="space-y-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">Description</span>
                  <input
                    value={description.name}
                    onChange={event => updateGroundSessionDescription(index, { name: event.target.value })}
                    disabled={!canEdit}
                    className={inputClass}
                    placeholder="Description"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">Charge method</span>
                  <SearchableSelect
                    value={description.pricingMode}
                    onChange={event => updateGroundSessionDescription(index, {
                      pricingMode: event.target.value === 'fixed' ? 'fixed' : 'flight_type_hourly',
                      flightTypeId: null,
                    })}
                    disabled={!canEdit}
                    className={inputClass}
                  >
                    <option value="flight_type_hourly">Hourly rate</option>
                    <option value="fixed">Fixed price</option>
                  </SearchableSelect>
                </label>

                {description.pricingMode === 'fixed' ? (
                  <label className="space-y-1">
                    <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">Price (incl. GST)</span>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={description.fixedRate}
                      onChange={event => updateGroundSessionDescription(index, { fixedRate: Number(event.target.value || 0) })}
                      disabled={!canEdit}
                      className={inputClass}
                    />
                  </label>
                ) : (
                  <div className="flex h-10 items-center rounded-md border border-blue-100 bg-blue-50 px-3 text-xs font-medium text-blue-800">
                    {description.rates.filter(rate =>
                      rate.enabled
                      && Number(rate.hourlyRate) > 0
                      && activeFlightTypes.some(type => type.id === rate.flightTypeId)
                    ).length} of {activeFlightTypes.length} rates enabled
                  </div>
                )}

                {canEdit && (
                  <button
                    type="button"
                    onClick={() => removeGroundSessionDescription(index)}
                    className="inline-flex h-10 w-10 items-center justify-center justify-self-end rounded-md text-red-600 hover:bg-red-50 sm:col-start-2 lg:col-start-auto"
                    title="Remove description"
                    aria-label={`Remove ${description.name || 'ground session type'}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>

              <label className="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-200">
                <input type="checkbox" checked={description.requiresTrainingRecord !== false}
                  onChange={event => updateGroundSessionDescription(index, { requiresTrainingRecord: event.target.checked })}
                  disabled={!canEdit} className="mt-1" />
                <span>Requires training record
                  <span className="block text-xs text-gray-500">Include these sessions in Outstanding Records. Turn off for exams recorded in the exam section.</span>
                </span>
              </label>

              {description.pricingMode === 'flight_type_hourly' && (
                <fieldset className="rounded-md border border-blue-100 bg-white p-2">
                  <legend className="sr-only">Hourly rates by Payment Type for {description.name || 'this ground session type'}</legend>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
                    {activeFlightTypes.map(type => {
                      const rate = description.rates.find(item => item.flightTypeId === type.id);
                      const enabled = rate?.enabled === true;
                      return (
                        <div
                          key={`${description.id}-${type.id}`}
                          className={`flex min-w-0 items-center gap-2 rounded-md border px-2 py-1.5 ${
                            enabled ? 'border-blue-200 bg-blue-50' : 'border-gray-200 bg-gray-50'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={enabled}
                            disabled={!canEdit}
                            onChange={event => updateGroundSessionRate(index, type.id, {
                              enabled: event.target.checked,
                            })}
                            className="h-4 w-4 shrink-0 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                            aria-label={`Allow ${type.name} for ${description.name || 'this ground session type'}`}
                          />
                          <span className="min-w-0 flex-1 truncate text-sm font-medium text-gray-800" title={type.name}>
                            {type.name}
                          </span>
                          <label className="relative w-24 shrink-0">
                            <span className="pointer-events-none absolute inset-y-0 left-2 flex items-center text-xs text-gray-500">$</span>
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              value={rate?.hourlyRate ?? 0}
                              onChange={event => updateGroundSessionRate(index, type.id, {
                                hourlyRate: Number(event.target.value || 0),
                              })}
                              disabled={!canEdit || !enabled}
                              className="w-full rounded-md border border-gray-300 py-1.5 pl-5 pr-7 text-right text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-50"
                              placeholder="0.00"
                              aria-label={`${type.name} hourly price including GST`}
                            />
                            <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center text-[10px] font-medium text-gray-500">/hr</span>
                          </label>
                        </div>
                      );
                    })}
                  </div>
                  {activeFlightTypes.length === 0 && (
                    <p className="px-2 py-3 text-sm text-gray-500">Add an active Payment Type before configuring hourly rates.</p>
                  )}
                  <p className="px-1 pt-2 text-xs text-gray-500">Enabled Payment Types appear when this session is logged. All prices include GST.</p>
                </fieldset>
              )}
            </div>
          ))}
          {draftGroundSessionDescriptions.length === 0 && (
            <div className="rounded-lg border border-dashed border-gray-300 bg-white px-4 py-6 text-sm text-gray-500">
              No ground-session descriptions yet.
            </div>
          )}
        </div>

      </section>

      <section className="space-y-4">
        <div>
          <h3 className="text-lg font-medium text-gray-900">Aircraft Rate Matrix</h3>
          <p className="text-sm text-gray-500 mt-1">Rates are edited on each aircraft record. This table shows the active, GST-inclusive rules currently feeding flight-log billing.</p>
        </div>
        <div className="overflow-hidden rounded-lg border border-gray-200">
          <table className="min-w-full divide-y divide-gray-200 text-sm">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-4 py-3 text-left font-medium text-gray-600">Aircraft</th>
                <th className="px-4 py-3 text-left font-medium text-gray-600">Payment Type</th>
                <th className="px-4 py-3 text-left font-medium text-gray-600">Charge</th>
                <th className="px-4 py-3 text-right font-medium text-gray-600">Solo (incl. GST)</th>
                <th className="px-4 py-3 text-right font-medium text-gray-600">Dual (incl. GST)</th>
                <th className="px-4 py-3 text-right font-medium text-gray-600">Surcharge (incl. GST)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 bg-white">
              {rateSummary.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-gray-400">No aircraft rates configured yet.</td>
                </tr>
              ) : (
                rateSummary.map((rate, index) => (
                  <tr key={`${rate.aircraft}-${rate.flightType}-${index}`}>
                    <td className="px-4 py-3 font-medium text-gray-900">{rate.aircraft}</td>
                    <td className="px-4 py-3 text-gray-700">{rate.flightType}</td>
                    <td className="px-4 py-3 text-gray-700 capitalize">{rate.chargeType.replace('_', ' ')}</td>
                    <td className="px-4 py-3 text-right text-gray-700">${rate.soloRate.toFixed(2)}</td>
                    <td className="px-4 py-3 text-right text-gray-700">${rate.dualRate.toFixed(2)}</td>
                    <td className="px-4 py-3 text-right text-gray-700">${rate.surcharge.toFixed(2)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
