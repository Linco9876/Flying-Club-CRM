import { XeroReviewList, MappingHistory, type XeroMappingVersion, type AccountingReviewRow } from './XeroReviewList';
import { ConnectionDetails, IntegrationSwitch, IntegrationNote } from './IntegrationControls';
import { IntegrationGroup } from './IntegrationGroup';
import { portalMessage } from '../../utils/portalMessage';
import { XeroAccountField, XeroField } from './XeroSetupHelp';
import { clearXeroReadCache, readXeroReference } from '../../lib/xeroReadCache';
import { Link, useLocation } from 'react-router-dom';
import { SearchableSelect } from '../common/SearchableSelect';
import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, ExternalLink, Loader2, RefreshCw, Sparkles, Unlink, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../../lib/supabase';
import { getSupabaseFunctionErrorMessage } from '../../lib/supabaseFunctionErrors';
import {
  isActiveXeroBankAccount,
} from '../../utils/xeroAccountRules';
import { requestFinancialProviderRefresh } from '../../context/financialProviderState';
import { useLatestEffect } from '../../hooks/useLatestEffect';
import { lazyWithRecovery } from '../../lib/lazyWithRecovery';
import { XERO_SYNC_QUEUE_ID } from '../../utils/settingsDeepLink';
import { PortalSectionLoader } from '../Layout/PortalSectionLoader';

const XeroSyncQueueCard = lazyWithRecovery(() => import('./XeroSyncQueueCard').then(module => ({ default: module.XeroSyncQueueCard })));

interface XeroIntegrationCardProps {
  canEdit: boolean;
  onFormChange?: () => void;
}

interface XeroSyncSettings {
  create_contacts?: boolean;
  sync_gift_vouchers?: boolean;
  revenue_account_code?: string | null;
  topup_account_code?: string | null;
  topup_receipt_account_code?: string | null;
  voucher_account_code?: string | null;
  voucher_revenue_account_code?: string | null;
  tax_type?: string | null;
  stripe_payment_account_code?: string | null;
  prepaid_payment_account_code?: string | null;
  stripe_fee_expense_account_code?: string | null;
  manual_flight_posting_enabled?: boolean;
  manual_flight_credit_enabled?: boolean;
  manual_flight_delivery_enabled?: boolean;
  flight_invoice_status_sync_enabled?: boolean;
  flight_invoice_due_days?: number;
}

interface XeroStatus {
  connected: boolean;
  tenantId: string | null;
  tenantName: string | null;
  tenantType: string | null;
  scope: string | null;
  expiresAt: string | null;
  connectedAt: string | null;
  updatedAt: string | null;
  configured: boolean;
  hasClientId: boolean;
  hasClientSecret: boolean;
  callbackUrl: string;
  scopes: string;
  expectedTenantId: string | null;
  connectionMode: 'disconnected' | 'inventory_only' | 'draft_only' | 'posting';
  postingEnabled: boolean;
  contained: boolean;
  hasEncryptionKey: boolean;
  pendingConnection?: {
    id: string;
    organisations: Array<{
      tenantId: string;
      tenantName: string;
      tenantType: string;
    }>;
    expiresAt: string;
  } | null;
  syncSettings: XeroSyncSettings;
}

interface XeroAccountOption {
  accountId: string;
  code: string;
  name: string;
  type: string;
  status: string;
  enablePaymentsToAccount: boolean;
}

interface XeroSettingsForm {
  createContacts: boolean;
  syncGiftVouchers: boolean;
  revenueAccountCode: string;
  topupAccountCode: string;
  topupReceiptAccountCode: string;
  voucherAccountCode: string;
  voucherRevenueAccountCode: string;
  taxType: string;
  stripePaymentAccountCode: string;
  prepaidPaymentAccountCode: string;
  stripeFeeExpenseAccountCode: string;
  manualFlightPostingEnabled: boolean;
  manualFlightCreditEnabled: boolean;
  manualFlightDeliveryEnabled: boolean;
  flightInvoiceStatusSyncEnabled: boolean;
  flightInvoiceDueDays: string;
}

const defaultForm: XeroSettingsForm = {
  createContacts: true,
  syncGiftVouchers: false,
  revenueAccountCode: '',
  topupAccountCode: '',
  topupReceiptAccountCode: '',
  voucherAccountCode: '',
  voucherRevenueAccountCode: '',
  taxType: '',
  stripePaymentAccountCode: '',
  prepaidPaymentAccountCode: '',
  stripeFeeExpenseAccountCode: '',
  manualFlightPostingEnabled: true,
  manualFlightCreditEnabled: true,
  manualFlightDeliveryEnabled: true,
  flightInvoiceStatusSyncEnabled: true,
  flightInvoiceDueDays: '0',
};

const fromStatus = (status?: XeroStatus | null): XeroSettingsForm => ({
  createContacts: status?.syncSettings?.create_contacts ?? true,
  syncGiftVouchers: status?.syncSettings?.sync_gift_vouchers ?? false,
  revenueAccountCode: status?.syncSettings?.revenue_account_code || '',
  topupAccountCode: status?.syncSettings?.topup_account_code || '',
  topupReceiptAccountCode: status?.syncSettings?.topup_receipt_account_code || '',
  voucherAccountCode: status?.syncSettings?.voucher_account_code || '',
  voucherRevenueAccountCode: status?.syncSettings?.voucher_revenue_account_code || '',
  taxType: status?.syncSettings?.tax_type || '',
  stripePaymentAccountCode: status?.syncSettings?.stripe_payment_account_code || '',
  prepaidPaymentAccountCode: status?.syncSettings?.prepaid_payment_account_code || '',
  stripeFeeExpenseAccountCode: status?.syncSettings?.stripe_fee_expense_account_code || '',
  manualFlightPostingEnabled: status?.syncSettings?.manual_flight_posting_enabled ?? true,
  manualFlightCreditEnabled: status?.syncSettings?.manual_flight_credit_enabled ?? true,
  manualFlightDeliveryEnabled: status?.syncSettings?.manual_flight_delivery_enabled ?? true,
  flightInvoiceStatusSyncEnabled: status?.syncSettings?.flight_invoice_status_sync_enabled ?? true,
  flightInvoiceDueDays: String(status?.syncSettings?.flight_invoice_due_days ?? 0),
});

const requiredXeroScopes = [
  'accounting.contacts',
  'accounting.invoices',
  'accounting.payments',
  'accounting.settings',
  'accounting.banktransactions',
  'accounting.manualjournals',
  'offline_access',
];

const missingRequiredScopes = (scope?: string | null) => {
  const granted = new Set(String(scope || '').split(/\s+/).filter(Boolean));
  return requiredXeroScopes.filter(required => !granted.has(required));
};

export const useXeroIntegration = ({ canEdit, onFormChange }: XeroIntegrationCardProps) => {
  const { search, hash } = useLocation();
  const reviewKey = new URLSearchParams(search).get('accountingReview');
  const accountingReviewSection = useRef<HTMLDivElement>(null);
  const reviewLinked = hash === '#xero-accounting-review' || Boolean(reviewKey);
  const queueLinked = hash === `#${XERO_SYNC_QUEUE_ID}`;
  const [accountsRequested, setAccountsRequested] = useState(reviewLinked);
  const [queueOpened, setQueueOpened] = useState(queueLinked);
  const [xeroStatus, setXeroStatus] = useState<XeroStatus | null>(null);
  const [xeroLoading, setXeroLoading] = useState(true);
  const [xeroLoaded, setXeroLoaded] = useState(false);
  const [statusLoadError, setStatusLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [accountsLoading, setAccountsLoading] = useState(false);
  const [accounts, setAccounts] = useState<XeroAccountOption[]>([]);
  const [creatingStripeAccount, setCreatingStripeAccount] = useState(false);
  const [creatingPrepaidAccount, setCreatingPrepaidAccount] = useState(false);
  const [creatingVoucherLiabilityAccount, setCreatingVoucherLiabilityAccount] = useState(false);
  const [creatingPrepaidLiabilityAccount, setCreatingPrepaidLiabilityAccount] = useState(false);
  const [creatingStripeFeeAccount, setCreatingStripeFeeAccount] = useState(false);
  const [showAccountTools, setShowAccountTools] = useState(false);
  const [selectedTenantId, setSelectedTenantId] = useState('');
  const [tenantConfirmation, setTenantConfirmation] = useState('');
  const [confirmingTenant, setConfirmingTenant] = useState(false);
  const [mappingVersions, setMappingVersions] = useState<XeroMappingVersion[]>([]);
  const [accountingReview, setAccountingReview] = useState<AccountingReviewRow[]>([]);
  const [reviewError, setReviewError] = useState('');
  const [reviewLoading, setReviewLoading] = useState(false);
  const [heldApplications,setHeldApplications]=useState(0);
  const [includeOptionalReview,setIncludeOptionalReview]=useState(false);
  const [mappingApprovalNote, setMappingApprovalNote] = useState('');
  const [mappingConfirmation, setMappingConfirmation] = useState('');
  const [mappingBusy, setMappingBusy] = useState(false);
  const [savingVoucherSync, setSavingVoucherSync] = useState(false);
  const [form, setForm] = useState<XeroSettingsForm>(defaultForm);
  const connected = Boolean(xeroStatus?.connected);
  const configured = Boolean(xeroStatus?.configured);
  const missingScopes = useMemo(() => connected ? missingRequiredScopes(xeroStatus?.scope) : [], [connected, xeroStatus?.scope]);
  const reconnectRequired = connected && missingScopes.length > 0;
  const targetedReview = accountingReview.find(row => row.key === reviewKey);

  useEffect(() => {
    if (reviewLinked && connected && (accountingReview.length || reviewError)) {
      accountingReviewSection.current?.focus({ preventScroll: true });
      accountingReviewSection.current?.scrollIntoView({ block: 'start' });
    }
  }, [reviewLinked, reviewKey, connected, accountingReview.length, reviewError]);

  useEffect(() => {
    if (!xeroLoaded || !queueLinked) return;
    const section = document.getElementById(XERO_SYNC_QUEUE_ID);
    section?.querySelector('summary')?.focus({ preventScroll: true });
    section?.scrollIntoView({ block: 'start' });
  }, [queueLinked, xeroLoaded]);

  const loadXeroStatus = useCallback(async () => {
    setXeroLoading(true);
    setStatusLoadError(null);
    try {
      const { data, error } = await supabase.functions.invoke<XeroStatus>('xero-connect', {
        body: { action: 'status' },
      });
      if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to load Xero connection'));
      setXeroStatus(data ?? null);
      setForm(fromStatus(data ?? null));
    } catch (error: any) {
      console.error('Error loading Xero connection:', error);
      setStatusLoadError(portalMessage(error?.message || '', 'Try again or contact support if this continues.'));
      setXeroStatus(null);
      setForm(fromStatus(null));
    } finally {
      setXeroLoading(false);
      setXeroLoaded(true);
    }
  }, []);

  useEffect(() => {
    loadXeroStatus();
  }, [loadXeroStatus]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const result = params.get('xero_connect');
    if (!result) return;

    if (result === 'success') {
      toast.success('Xero organisation linked');
      requestFinancialProviderRefresh();
    } else if (result === 'select') {
      toast('Select and confirm the exact Xero organisation below. Posting will remain disabled.');
    } else {
      toast.error('Xero could not be linked. Check your access to the club’s Xero organisation and try again.');
    }

    params.delete('xero_connect');
    params.delete('xero_error');
    const cleanQuery = params.toString();
    window.history.replaceState({}, '', `${window.location.pathname}${cleanQuery ? `?${cleanQuery}` : ''}`);
  }, [loadXeroStatus]);

  const updateForm = <K extends keyof XeroSettingsForm>(key: K, value: XeroSettingsForm[K]) => {
    setForm(prev => ({ ...prev, [key]: value }));
    onFormChange?.();
  };

  const loadAccounts = useCallback(async (force = false) => {
    if (!connected) return;
    setAccountsLoading(true);
    try {
      const data = await readXeroReference<{accounts?:XeroAccountOption[]}>('list-accounts', force);
      setAccounts((data?.accounts || []).filter(account => account.status === 'ACTIVE' && account.code));
    } catch (error: any) {
      console.error('Error loading Xero accounts:', error);
      toast.error(error?.message || 'Failed to load Xero accounts');
    } finally {
      setAccountsLoading(false);
    }
  }, [connected]);

  useEffect(() => {
    if (!connected) {
      setAccounts([]);
      return;
    }
    if (accountsRequested) void loadAccounts();
  }, [accountsRequested, connected, loadAccounts]);

  const loadMappingVersions = useCallback(async () => {
    if (!connected) return;
    setReviewLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke<{ versions?: XeroMappingVersion[]; review?: AccountingReviewRow[]; heldApplications?: number }>('xero-sync', {
        body: { action: 'list-mapping-versions' },
      });
      if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to load Xero mappings'));
      setReviewError('');
      setAccountingReview(data?.review || []);
      setHeldApplications(data?.heldApplications || 0);
      setMappingVersions(data?.versions || []);
    } catch (error) {
      setReviewError('Could not load accounting settings. Refresh to try again.');
      throw error;
    } finally {
      setReviewLoading(false);
    }
  }, [connected]);

  useEffect(() => {
    if (connected) {
      loadMappingVersions().catch(error => console.error('Error loading Xero mappings:', error));
    } else {
      setMappingVersions([]);
      setAccountingReview([]);
      setHeldApplications(0);
      setReviewError('');
    }
  }, [connected, loadMappingVersions, xeroStatus]);

  const toggleVoucherSync = async (enabled: boolean) => {
    if (!canEdit || statusLoadError) return;
    if (enabled && !window.confirm('Enable Xero posting for new live Stripe vouchers using the approved accounting settings?')) return;

    setSavingVoucherSync(true);
    try {
      const { error } = await supabase.functions.invoke('xero-sync', {
        body: { action: 'set-voucher-sync', enabled },
      });
      if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to update Xero voucher sync'));
      setXeroStatus(current => current && ({
        ...current,
        syncSettings: { ...current.syncSettings, sync_gift_vouchers: enabled },
      }));
      setForm(current => ({ ...current, syncGiftVouchers: enabled }));
      requestFinancialProviderRefresh();
      toast.success(enabled ? 'Xero voucher sync enabled' : 'Xero voucher sync paused');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to update Xero voucher sync');
    } finally {
      setSavingVoucherSync(false);
    }
  };

  const createStripeClearingAccount = async () => {
    if (!connected || !canEdit) return;
    setCreatingStripeAccount(true);
    try {
      const { data, error } = await supabase.functions.invoke<{ created?: boolean; account?: XeroAccountOption }>('xero-sync', {
        body: { action: 'ensure-stripe-clearing-account' },
      });
      if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to create Stripe clearing account'));

      clearXeroReadCache();
      const account = data?.account;
      if (account?.code) {
        setAccounts(prev => {
          const merged = [...prev.filter(existing => existing.code !== account.code), account];
          return merged.sort((left, right) => left.name.localeCompare(right.name));
        });
        updateForm('stripePaymentAccountCode', account.code);
      }

      toast.success(data?.created ? 'Stripe clearing account created in Xero' : 'Stripe clearing account already exists in Xero');
    } catch (error: any) {
      console.error('Error creating Stripe clearing account:', error);
      toast.error(error?.message || 'Failed to create Stripe clearing account');
    } finally {
      setCreatingStripeAccount(false);
    }
  };

  const createPrepaidClearingAccount = async () => {
    if (!connected || !canEdit) return;
    setCreatingPrepaidAccount(true);
    try {
      const { data, error } = await supabase.functions.invoke<{ created?: boolean; account?: XeroAccountOption }>('xero-sync', {
        body: { action: 'ensure-prepaid-clearing-account' },
      });
      if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to create prepaid clearing account'));

      clearXeroReadCache();
      const account = data?.account;
      if (account?.code) {
        setAccounts(prev => {
          const merged = [...prev.filter(existing => existing.code !== account.code), account];
          return merged.sort((left, right) => left.name.localeCompare(right.name));
        });
        updateForm('prepaidPaymentAccountCode', account.code);
      }

      toast.success(data?.created ? 'Prepaid clearing account created in Xero' : 'Prepaid clearing account already exists in Xero');
    } catch (error: any) {
      console.error('Error creating prepaid clearing account:', error);
      toast.error(error?.message || 'Failed to create prepaid clearing account');
    } finally {
      setCreatingPrepaidAccount(false);
    }
  };

  const createVoucherLiabilityAccount = async () => {
    if (!connected || !canEdit) return;
    setCreatingVoucherLiabilityAccount(true);
    try {
      const { data, error } = await supabase.functions.invoke<{ created?: boolean; account?: XeroAccountOption }>('xero-sync', {
        body: { action: 'ensure-voucher-liability-account' },
      });
      if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to create gift voucher liability account'));

      clearXeroReadCache();
      const account = data?.account;
      if (account?.code) {
        setAccounts(prev => {
          const merged = [...prev.filter(existing => existing.code !== account.code), account];
          return merged.sort((left, right) => left.name.localeCompare(right.name));
        });
        updateForm('voucherAccountCode', account.code);
      }

      toast.success(data?.created ? 'Gift voucher liability account created in Xero' : 'Gift voucher liability account already exists in Xero');
    } catch (error: any) {
      console.error('Error creating gift voucher liability account:', error);
      toast.error(error?.message || 'Failed to create gift voucher liability account');
    } finally {
      setCreatingVoucherLiabilityAccount(false);
    }
  };

  const createPrepaidLiabilityAccount = async () => {
    if (!connected || !canEdit) return;
    setCreatingPrepaidLiabilityAccount(true);
    try {
      const { data, error } = await supabase.functions.invoke<{ created?: boolean; account?: XeroAccountOption }>('xero-sync', {
        body: { action: 'ensure-prepaid-liability-account' },
      });
      if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to create member prepaid liability account'));

      clearXeroReadCache();
      const account = data?.account;
      if (account?.code) {
        setAccounts(prev => {
          const merged = [...prev.filter(existing => existing.code !== account.code), account];
          return merged.sort((left, right) => left.name.localeCompare(right.name));
        });
        updateForm('topupAccountCode', account.code);
      }

      toast.success(data?.created ? 'Member prepaid liability account created in Xero' : 'Member prepaid liability account already exists in Xero');
    } catch (error: any) {
      console.error('Error creating member prepaid liability account:', error);
      toast.error(error?.message || 'Failed to create member prepaid liability account');
    } finally {
      setCreatingPrepaidLiabilityAccount(false);
    }
  };

  const createStripeFeeExpenseAccount = async () => {
    if (!connected || !canEdit) return;
    setCreatingStripeFeeAccount(true);
    try {
      const { data, error } = await supabase.functions.invoke<{ created?: boolean; account?: XeroAccountOption }>('xero-sync', {
        body: { action: 'ensure-stripe-fee-expense-account' },
      });
      if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to create Stripe fees expense account'));

      clearXeroReadCache();
      const account = data?.account;
      if (account?.code) {
        setAccounts(prev => {
          const merged = [...prev.filter(existing => existing.code !== account.code), account];
          return merged.sort((left, right) => left.name.localeCompare(right.name));
        });
        updateForm('stripeFeeExpenseAccountCode', account.code);
      }

      toast.success(data?.created ? 'Stripe fees expense account created in Xero' : 'Stripe fees expense account already exists in Xero');
    } catch (error: any) {
      console.error('Error creating Stripe fees expense account:', error);
      toast.error(error?.message || 'Failed to create Stripe fees expense account');
    } finally {
      setCreatingStripeFeeAccount(false);
    }
  };

  const connectXero = async () => {
    if (!canEdit) return;
    const confirmation = window.prompt(
      'For safety, type CONNECT XERO to continue. You will explicitly select the organisation after signing in.',
    );
    if (confirmation !== 'CONNECT XERO') return;
    setXeroLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke<{ url?: string; error?: string; callbackUrl?: string }>('xero-connect', {
        body: { action: 'start', confirmation },
      });
      if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to start Xero connection'));
      if (!data?.url) throw new Error(data?.error || 'Xero could not open the sign-in page.');
      window.location.href = data.url;
    } catch (error: any) {
      console.error('Error starting Xero connection:', error);
      toast.error(portalMessage(error?.message || '', 'Xero could not be linked. Try again or contact support.'));
    } finally {
      setXeroLoading(false);
    }
  };

  const disconnectXero = async () => {
    if (!canEdit || !window.confirm('Disconnect Xero? Syncing will stop. Existing billing records will be kept.')) return;
    const confirmation = window.prompt('Type DISCONNECT XERO to confirm.');
    if (confirmation !== 'DISCONNECT XERO') return;
    setXeroLoading(true);
    try {
      const { error } = await supabase.functions.invoke('xero-connect', {
        body: { action: 'disconnect', confirmation },
      });
      if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to disconnect Xero'));
      toast.success('Xero disconnected');
      await loadXeroStatus();
      requestFinancialProviderRefresh();
    } catch (error: any) {
      console.error('Error disconnecting Xero:', error);
      toast.error(error?.message || 'Failed to disconnect Xero');
    } finally {
      setXeroLoading(false);
    }
  };

  const pendingConnection = xeroStatus?.pendingConnection;
  const selectedOrganisation = pendingConnection?.organisations.find(
    organisation => organisation.tenantId === selectedTenantId,
  );
  const requiredTenantConfirmation = selectedOrganisation
    ? `CONNECT ${selectedOrganisation.tenantName.toUpperCase()}`
    : '';

  const confirmXeroOrganisation = async () => {
    if (!pendingConnection || !selectedOrganisation || !canEdit) return;
    setConfirmingTenant(true);
    try {
      const { data, error } = await supabase.functions.invoke<XeroStatus>('xero-connect', {
        body: {
          action: 'confirm-organisation',
          pendingConnectionId: pendingConnection.id,
          tenantId: selectedOrganisation.tenantId,
          confirmation: tenantConfirmation,
        },
      });
      if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to confirm Xero organisation'));
      setXeroStatus(data ?? null);
      setForm(fromStatus(data ?? null));
      setSelectedTenantId('');
      setTenantConfirmation('');
      toast.success(`${selectedOrganisation.tenantName} selected. Posting remains disabled.`);
      requestFinancialProviderRefresh();
    } catch (error: any) {
      toast.error(error?.message || 'Failed to confirm Xero organisation');
    } finally {
      setConfirmingTenant(false);
    }
  };

  const saveMappingDraft = async () => {
    setMappingBusy(true);
    try {
      const { error } = await supabase.functions.invoke('xero-sync', {
        body: { action: 'save-mapping-draft', includeOptional: includeOptionalReview, reviewKey: targetedReview?.key },
      });
      if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to save mapping draft'));
      await loadMappingVersions();
      setMappingApprovalNote('');
      setMappingConfirmation('');
      toast.success('Draft mapping saved for accountant review');
    } catch (error: any) {
      toast.error(error?.message || 'Failed to save mapping draft');
    } finally {
      setMappingBusy(false);
    }
  };

  const retryReviewedApplications=async()=>{
    if(!window.confirm(`Retry ${heldApplications} membership application invoice(s) held for changed accounting settings? The server will check approval again before queueing them.`))return;
    setMappingBusy(true);
    try{const {data,error}=await supabase.functions.invoke('xero-sync',{body:{action:'retry-reviewed-membership-applications',confirm:true}});if(error)throw new Error(await getSupabaseFunctionErrorMessage(error,'Could not retry held applications'));toast.success(`${data.released} application invoice(s) queued for retry`);await loadMappingVersions();}
    catch(error:any){toast.error(error.message);}finally{setMappingBusy(false);}
  };
  const latestDraftMapping = mappingVersions.find(version => version.status === 'draft');
  const approveMapping = async () => {
    if (!latestDraftMapping) return;
    setMappingBusy(true);
    try {
      const { error } = await supabase.functions.invoke('xero-sync', {
        body: {
          action: 'approve-mapping-version',
          mappingVersionId: latestDraftMapping.id,
          confirmation: mappingConfirmation,
          approvalNote: mappingApprovalNote,
        },
      });
      if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to approve mapping'));
      await loadMappingVersions();
      setMappingApprovalNote('');
      setMappingConfirmation('');
      toast.success('Accounting settings approved. Billing switches are unchanged.');
    } catch (error: any) {
      toast.error(error?.message || 'Failed to approve mapping');
    } finally {
      setMappingBusy(false);
    }
  };

  const saveSettings = async () => {
    if (statusLoadError) {
      const message = 'Refresh Xero status before saving accounting settings.';
      toast.error(message);
      throw new Error(message);
    }
    if (!canEdit) return;
    const dueDays = Number(form.flightInvoiceDueDays);
    if (!/^\d+$/.test(form.flightInvoiceDueDays) || !Number.isInteger(dueDays) || dueDays > 90) {
      const message = 'Enter a whole number from 0 to 90 for flight invoice payment terms.';
      toast.error(message);
      throw new Error(message);
    }
    setSaving(true);
    try {
      const { data, error } = await supabase.functions.invoke<XeroStatus>('xero-connect', {
        body: { action: 'save-settings', settings: { ...form, flightInvoiceDueDays: dueDays } },
      });
      if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to save Xero settings'));
      setXeroStatus(data ?? null);
      setForm(fromStatus(data ?? null));
      toast.success('Xero sync settings saved');
      requestFinancialProviderRefresh();
    } catch (error: any) {
      console.error('Error saving Xero settings:', error);
      toast.error(error?.message || 'Failed to save Xero settings');
      throw error;
    } finally {
      setSaving(false);
    }
  };

  useLatestEffect(() => {
    (window as any).__integrationsSettingsSave = saveSettings;
    (window as any).__integrationsSettingsCancel = () => {
      setForm(fromStatus(xeroStatus));
      setShowAccountTools(false);
    };

    return () => {
      delete (window as any).__integrationsSettingsSave;
      delete (window as any).__integrationsSettingsCancel;
    };
  }, [saveSettings, xeroStatus]);

  const incomeAccounts = useMemo(
    () => accounts.filter(account => ['REVENUE', 'SALES', 'OTHERINCOME'].includes(account.type)),
    [accounts],
  );
  const expenseAccounts = useMemo(
    () => accounts.filter(account => ['EXPENSE', 'DIRECTCOSTS', 'OVERHEADS'].includes(account.type)),
    [accounts],
  );
  const bankAccounts = useMemo(
    () => accounts.filter(isActiveXeroBankAccount),
    [accounts],
  );
  const paymentAccounts = useMemo(
    () => accounts.filter(account => account.status === 'ACTIVE' && Boolean(account.code) && (account.type === 'BANK' || (account.type === 'CURRENT' && account.enablePaymentsToAccount))),
    [accounts],
  );
  const allActiveAccounts = useMemo(
    () => [...accounts].sort((left, right) => left.name.localeCompare(right.name)),
    [accounts],
  );
  const saved = fromStatus(xeroStatus);
  const dirty = (Object.keys(saved) as (keyof XeroSettingsForm)[]).some(key => form[key] !== saved[key]);
  const statusLabel = pendingConnection ? 'Confirm organisation' : reconnectRequired
    ? 'Reconnect required'
    : connected
    ? 'Connected'
    : statusLoadError
      ? 'Could not confirm'
      : configured
        ? 'Ready to connect'
        : 'Unavailable';
  const statusDetail = reconnectRequired
    ? 'Reconnect Xero to restore access to all accounting features.'
    : connected
      ? 'Automatic billing is controlled separately. Disconnecting stops syncing and keeps existing billing records.'
      : statusLoadError
        ? 'Refresh to check the connection before making changes.'
        : configured
          ? 'Link the club’s Xero organisation to view invoices and credit. Automatic billing will stay off.'
          : 'Xero is unavailable. Contact support if you need to link the club’s account.';

  const connection = (
    <ConnectionDetails
      account={xeroStatus?.tenantName || 'Xero organisation'}
      connectedAt={connected ? xeroStatus?.connectedAt : null}
      description={statusDetail}
    >
      <div className="flex flex-wrap gap-2">
        {connected ? (
          canEdit && reconnectRequired ? (
            <button
              type="button"
              onClick={connectXero}
              disabled={dirty || xeroLoading || Boolean(statusLoadError) || Boolean(xeroStatus) && !configured}
              className="inline-flex items-center gap-2 rounded-md bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {xeroLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ExternalLink className="h-4 w-4" />}
              Reconnect Xero
            </button>
          ) : canEdit && (
            <button
              type="button"
              onClick={disconnectXero}
              disabled={dirty || xeroLoading}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-red-200 bg-white px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-60 dark:text-red-300"
            >
              <Unlink className="h-4 w-4" />
              Disconnect
            </button>
          )
        ) : (
          canEdit && (
            <button
              type="button"
              onClick={connectXero}
              disabled={dirty || xeroLoading || Boolean(statusLoadError) || Boolean(xeroStatus) && !configured}
              className="inline-flex items-center gap-2 rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {xeroLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ExternalLink className="h-4 w-4" />}
              Connect Xero
            </button>
          )
        )}
      </div>
    </ConnectionDetails>
  );
  const showConnection = !connected || reconnectRequired;
  const reviewRows = accountingReview
    .filter(row => row.required || row === targetedReview || includeOptionalReview)
    .sort((a, b) => Number(b === targetedReview) - Number(a === targetedReview)
      || Number(a.state === 'Approved') - Number(b.state === 'Approved')
      || Number(b.required) - Number(a.required));
  const reviewNotice = reviewError ? 'Refresh needed'
    : heldApplications ? 'Invoices on hold'
    : latestDraftMapping ? 'Draft awaiting approval'
    : accountingReview.some(row => (row.required || row === targetedReview) && row.state !== 'Approved') ? 'Needs review'
    : undefined;

  const details = !xeroLoaded ? <PortalSectionLoader message="Checking Xero" compact /> : (
    <div className="min-w-0 space-y-3">
      {showConnection && !pendingConnection && connection}
      {statusLoadError && (
        <div role="alert" className="mt-5 rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
          <p className="font-semibold">Xero status could not be confirmed.</p>
          <p className="mt-1">{statusLoadError}</p>
        </div>
      )}

      {pendingConnection && (
        <div className="mt-5 rounded-xl border-2 border-blue-300 bg-blue-50 p-4 text-sm text-blue-950">
          <p className="font-semibold">Choose the exact Xero organisation</p>
          <p className="mt-1 text-blue-800">
            Nothing is connected until you select an organisation and type its full confirmation phrase.
            Automatic posting stays off after connection.
          </p>
          <label className="mt-4 block font-medium" htmlFor="xero-tenant-selection">
            Xero organisation
          </label>
          <SearchableSelect
            id="xero-tenant-selection"
            value={selectedTenantId}
            onChange={event => {
              setSelectedTenantId(event.target.value);
              setTenantConfirmation('');
            }}
            className="mt-1 w-full rounded-md border border-blue-300 bg-white px-3 py-2 text-gray-950"
          >
            <option value="">Select an organisation</option>
            {pendingConnection.organisations.map(organisation => (
              <option key={organisation.tenantId} value={organisation.tenantId}>
                {organisation.tenantName} ({organisation.tenantType})
              </option>
            ))}
          </SearchableSelect>
          {selectedOrganisation && (
            <>
              <label className="mt-3 block font-medium" htmlFor="xero-tenant-confirmation">
                Type <span className="font-mono">{requiredTenantConfirmation}</span>
              </label>
              <input
                id="xero-tenant-confirmation"
                value={tenantConfirmation}
                onChange={event => setTenantConfirmation(event.target.value)}
                autoComplete="off"
                className="mt-1 w-full rounded-md border border-blue-300 bg-white px-3 py-2 text-gray-950"
              />
              <button
                type="button"
                onClick={confirmXeroOrganisation}
                disabled={!canEdit || confirmingTenant || tenantConfirmation.toUpperCase() !== requiredTenantConfirmation}
                className="mt-3 inline-flex items-center gap-2 rounded-md bg-blue-700 px-4 py-2 font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {confirmingTenant && <Loader2 className="h-4 w-4 animate-spin" />}
                Confirm organisation
              </button>
            </>
          )}
        </div>
      )}

      {connected && xeroStatus?.contained && (
        <div className="mt-5 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          <p className="font-semibold">Automatic sending to Xero is restricted</p>
          <p className="mt-1">
            You can check existing Xero information while automatic financial posting is restricted.
            Separately authorised admin actions, such as linking or updating a contact, may still be available. Connecting or saving account choices here does not enable automatic billing.
          </p>
        </div>
      )}

      {reconnectRequired && (
        <div className="mt-5 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <p className="font-semibold">Xero needs to be re-authorised.</p>
          <p className="mt-1">
            Some features, including access to member credit, may be unavailable.
            Choose <span className="font-semibold">Reconnect Xero</span> with an authorised Xero login. Voucher journals require Reports access.
          </p>
        </div>
      )}

      <fieldset aria-label="Xero settings" disabled={xeroLoading || saving || Boolean(statusLoadError)} className="min-w-0 divide-y divide-gray-200 rounded-xl border border-gray-200 dark:divide-slate-700 dark:border-slate-700">
        <IntegrationGroup id="xero-flight-policy" title="Flight invoices" initialOpen={hash === '#xero-flight-policy'}
          description="Approvals, prepaid credit, email delivery and payment terms">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pb-4 text-sm">
            <p className="min-w-0 flex-1 basis-60 leading-relaxed text-gray-600 dark:text-gray-300">
              An admin checks the pilot’s rate and approves each charge before invoicing.
            </p>
            <Link className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-gray-300 px-3 font-semibold text-blue-700 hover:bg-blue-50 dark:border-slate-600 dark:text-blue-300"
              to="/financial-dashboard?view=flight-invoices">Open Flight invoices <ArrowUpRight aria-hidden="true" className="h-4 w-4" /></Link>
          </div>
          <div className="divide-y divide-gray-200 border-y border-gray-200 dark:divide-slate-700 dark:border-slate-700">
            {([
              ['manualFlightPostingEnabled', 'Allow approved flight invoices', 'Admins can create an invoice in Xero after checking the charge. Pausing this keeps reviews and existing invoices available.'],
              ['manualFlightCreditEnabled', 'Allow flight credit allocation', 'Admins can apply verified prepaid funds or credit notes to PAYG and Pre-Paid invoices.'],
              ['manualFlightDeliveryEnabled', 'Allow emailing PAYG invoices', 'Admins can email an approved invoice. Payment links require live Stripe payments and a clearing account.'],
              ['flightInvoiceStatusSyncEnabled', 'Check flight invoice status automatically', 'Show payments recorded in Xero on linked invoices. Corrections and payments on hold still need review.'],
            ] as const).map(([key, label, help]) => (
              <IntegrationSwitch key={key} title={label} checked={form[key]} disabled={!canEdit}
                onChange={enabled => updateForm(key, enabled)}>{help}</IntegrationSwitch>
            ))}
            <label className="flex flex-wrap items-center justify-between gap-3 py-4 text-sm">
              <span className="min-w-0 flex-1 basis-48">
                <span className="block font-semibold text-gray-900 dark:text-gray-100">Flight invoice payment terms</span>
                <span className="mt-1 block text-gray-600 dark:text-gray-300">Calendar days from issue. Enter 0 for payment on the issue date.</span>
              </span>
              <span className="inline-flex items-center gap-2 text-gray-700 dark:text-gray-200">
                <input type="number" min="0" max="90" step="1" className="min-h-11 w-20 rounded-lg border border-gray-300 bg-white px-2 py-2 text-center font-semibold dark:border-slate-600 dark:bg-slate-900"
                  value={form.flightInvoiceDueDays} disabled={!canEdit}
                  onChange={event => updateForm('flightInvoiceDueDays', event.target.value)} /> days
              </span>
            </label>
          </div>
          <div className="mt-4">
            <IntegrationNote title="Rates, levies and visitor flights">
              <p>Flight invoices require Xero posting mode. Manage rates and levies in the aircraft’s pricing settings and income accounts under Accounts &amp; GST.</p>
              <p>For one-off visitors, use one active Xero contact named <strong>BFC Visitor Flights</strong>. Keep its billing email and invoice recipients blank and reminders off. Each approved PAYG invoice includes the visitor’s name and aircraft in its reference.</p>
              <p>Match clubhouse EFTPOS by invoice number or email an individual link when live Stripe is ready.</p>
            </IntegrationNote>
          </div>
        </IntegrationGroup>

        <IntegrationGroup title="Accounts & GST" description="Contacts, top-ups, vouchers, income and payment accounts"
          onOpen={() => setAccountsRequested(true)}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1 basis-64">
              <p className="text-sm leading-relaxed text-gray-600 dark:text-gray-300">Save account changes, then approve them under Accounting review before posting affected charges.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void loadAccounts(true)}
                disabled={!connected || accountsLoading}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {accountsLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                {accounts.length > 0 ? 'Refresh Xero accounts' : 'Load Xero accounts'}
              </button>
              {canEdit && connected && !xeroStatus?.contained && (
                <button
                  type="button"
                  onClick={() => setShowAccountTools(true)}
                  className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm font-medium text-blue-700 hover:bg-blue-100"
                >
                  <Sparkles className="h-4 w-4" />
                  Create accounts
                </button>
              )}
            </div>
          </div>

          <div className="mt-3">
            <IntegrationNote title="Choosing an account">
              <p>Income records what the club earns. Unused credit and vouchers are services the club owes. Clearing accounts help match payments to bank deposits. Check with your bookkeeper if you’re unsure.</p>
              <p>Portal prices include any applicable GST. The GST code tells Xero how to split that amount.</p>
            </IntegrationNote>
          </div>
          <div className="mt-4 divide-y divide-gray-200 border-y border-gray-200 dark:divide-slate-700 dark:border-slate-700">
            <IntegrationSwitch title="Create Xero contacts for members" checked={form.createContacts}
              disabled={!canEdit || xeroStatus?.contained} onChange={enabled => updateForm('createContacts', enabled)}>
              Use the member profile as the source for customer details.
            </IntegrationSwitch>
            <IntegrationSwitch title="Include gift vouchers" checked={form.syncGiftVouchers}
              disabled={!canEdit || savingVoucherSync || Boolean(statusLoadError) ||
                (!form.syncGiftVouchers && (xeroStatus?.contained || !xeroStatus?.postingEnabled))}
              onChange={enabled => void toggleVoucherSync(enabled)}>
              Record new live Stripe voucher sales as a liability and recognise income when the flight is logged.
              Save and approve the voucher accounts and GST first. This switch takes effect immediately.
            </IntegrationSwitch>
          </div>
          <section className="mt-5">
            <h4 className="font-semibold text-gray-900 dark:text-gray-100">Flight income &amp; GST</h4>
            <div className="mt-1 grid items-start gap-x-5 gap-y-3 integration-account-fields">
              <XeroAccountField id="xero-flight-income-account" label="Flight income account"
                help="Where flight and ground-session earnings are recorded. Choose the club’s existing income category. A payment type with its own account mapping takes priority over this default."
                value={form.revenueAccountCode} accounts={incomeAccounts} placeholder="Select income account"
                disabled={!canEdit} onChange={value => updateForm('revenueAccountCode', value)}
              />
              <XeroField id="xero-gst-code-bookkeeper-setting" label="GST code (bookkeeper setting)"
                help="Use the exact Xero tax code to override the income account’s default. Prices already include any applicable GST. Review and approve accounting settings after changing the code.">
                <input id="xero-gst-code-bookkeeper-setting"
                  value={form.taxType}
                  disabled={!canEdit}
                  onChange={event => updateForm('taxType', event.target.value)}
                  placeholder="Leave blank for the account default"
                  className="min-h-11 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
                />
              </XeroField>
            </div>
          </section>
          <section className="mt-5">
            <h4 className="font-semibold text-gray-900 dark:text-gray-100">Member credit &amp; top-ups</h4>
            <div className="mt-1 grid items-start gap-x-5 gap-y-3 integration-account-fields">
              <XeroAccountField id="xero-unused-member-credit" label="Unused member credit"
                help="A liability means money the club still owes in services or refunds. This category holds prepaid value before it is used. It is not income from a flight and is separate from the bank receiving the money. Confirm the existing credit setup with your bookkeeper."
                value={form.topupAccountCode} accounts={allActiveAccounts} placeholder="Select liability account"
                disabled={!canEdit} onChange={value => updateForm('topupAccountCode', value)}
              />
              <XeroAccountField id="xero-bank-account-receiving-top-ups" label="Bank account receiving top-ups"
                help="Required for top-up syncing. Choose the existing Xero bank account used to record member top-up receipts. This records where the money arrived. Selecting it does not transfer money. Ask your bookkeeper which account matches the payment process."
                value={form.topupReceiptAccountCode} accounts={bankAccounts} placeholder="Select an existing bank account"
                disabled={!canEdit} onChange={value => updateForm('topupReceiptAccountCode', value)}
              />
              <XeroAccountField id="xero-prepaid-payment-matching-account" label="Prepaid payment matching account"
                help="Used by payment flows that require a clearing account. Existing Xero overpayments and prepayments are applied directly to invoices. This setting does not create new member credit. Ask your bookkeeper before choosing or creating an account."
                value={form.prepaidPaymentAccountCode} accounts={paymentAccounts} placeholder="Select payments-enabled account"
                disabled={!canEdit} onChange={value => updateForm('prepaidPaymentAccountCode', value)}
              />
            </div>
          </section>
          <section className="mt-5">
            <h4 className="font-semibold text-gray-900 dark:text-gray-100">Gift vouchers</h4>
            <div className="mt-1 grid items-start gap-x-5 gap-y-3 integration-account-fields">
              <XeroAccountField id="xero-unused-gift-voucher-value" label="Unused gift voucher value"
                help="Holds the value of paid vouchers until the flight is flown. Redemption moves the value into income without a second invoice. Existing Wix vouchers need their original payments reconciled before import so sales are not counted twice."
                value={form.voucherAccountCode} accounts={allActiveAccounts} placeholder="Select liability account"
                disabled={!canEdit} onChange={value => updateForm('voucherAccountCode', value)}
              />
              <XeroAccountField id="xero-voucher-redemption-income" label="Voucher redemption income"
                help="This income account records voucher revenue when the flight is logged. Choose an existing Xero income account."
                value={form.voucherRevenueAccountCode} accounts={incomeAccounts} placeholder="Select voucher income account"
                disabled={!canEdit} onChange={value => updateForm('voucherRevenueAccountCode', value)}
              />
            </div>
          </section>
          <section className="mt-5">
            <h4 className="font-semibold text-gray-900 dark:text-gray-100">Stripe payments</h4>
            <div className="mt-1 grid items-start gap-x-5 gap-y-3 integration-account-fields">
              <XeroAccountField id="xero-card-payments-waiting-for-payout" label="Card payments waiting for payout"
                help="A clearing account temporarily tracks payments collected by Stripe before they reach the club bank account. Your bookkeeper matches Stripe payouts and fees against it. Use the dedicated Stripe account, not Tyro or Square."
                value={form.stripePaymentAccountCode} accounts={paymentAccounts} placeholder="Select payments-enabled account"
                disabled={!canEdit} onChange={value => updateForm('stripePaymentAccountCode', value)}
              />
              <XeroAccountField id="xero-stripe-processing-fees" label="Stripe processing fees"
                help="Where Stripe transaction fees are recorded as a cost to the club. Keep fees separate from flight income so the full customer payment and the smaller bank payout can be matched."
                value={form.stripeFeeExpenseAccountCode} accounts={expenseAccounts} placeholder="Select expense account"
                disabled={!canEdit} onChange={value => updateForm('stripeFeeExpenseAccountCode', value)}
              />
            </div>
          </section>
        </IntegrationGroup>

        {connected && (
          <IntegrationGroup title="Accounting review" description="Check mappings, approve changes and view past versions"
            initialOpen={reviewLinked} notice={reviewNotice} onOpen={() => setAccountsRequested(true)}>
            <div id="xero-accounting-review" ref={accountingReviewSection} tabIndex={-1} className="min-w-0 scroll-mt-48">
              <div className="flex flex-wrap items-start justify-between gap-3 text-sm">
                <p className="min-w-0 flex-1 basis-64 leading-relaxed text-gray-600 dark:text-gray-300">
                  Changes put affected new transactions on hold. Edit the source settings, then refresh the review.
                  Approval leaves existing invoices and billing controls unchanged.
                </p>
                <button type="button" onClick={() => loadMappingVersions().catch(error => toast.error(error.message))}
                  disabled={mappingBusy || reviewLoading}
                  className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-gray-300 px-3 font-medium text-blue-700 hover:bg-blue-50 disabled:opacity-50 dark:border-slate-700 dark:text-blue-300">
                  <RefreshCw aria-hidden="true" className={`h-4 w-4 ${reviewLoading ? 'animate-spin' : ''}`} />
                  Refresh review
                </button>
              </div>
              {reviewError && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">{reviewError}</p>}
              <div className="mt-3 border-y border-gray-200 dark:border-slate-700">
                <IntegrationSwitch title="Include optional workflows" checked={includeOptionalReview}
                  disabled={mappingBusy || reviewLoading} onChange={setIncludeOptionalReview}>
                  Adds optional transaction types to this review. Configured ground-session rates are already included.
                </IntegrationSwitch>
              </div>
              {reviewLoading && <p role="status" className="mt-4 text-sm text-gray-600">Checking account mappings…</p>}
              {!reviewError && reviewRows.length > 0 && (
                <XeroReviewList rows={reviewRows} target={targetedReview} accounts={accounts} />
              )}
              {!reviewLoading && !reviewError && !reviewRows.length && (
                <p className="mt-4 rounded-lg bg-gray-50 p-4 text-sm text-gray-700">No transaction types in this review.</p>
              )}
              {canEdit && (
                <button
                  type="button"
                  onClick={saveMappingDraft}
                  disabled={dirty || mappingBusy || reviewLoading || Boolean(reviewError) || !accountingReview.length ||
                    accountingReview.some(row => (row.required || row === targetedReview) && row.issues.length > 0)}
                  className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {mappingBusy && <Loader2 className="h-4 w-4 animate-spin" />}
                  Save these settings for review
                </button>
              )}
              <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">
                {dirty ? 'Save or cancel your Xero changes before reviewing a draft.' : 'Approved mappings carry forward if the saved settings still match.'}
              </p>

              {heldApplications>0 && <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
                <p>{heldApplications} membership application {heldApplications === 1 ? 'invoice is' : 'invoices are'} on hold. Approve the relevant settings, then retry. Other holds stay in place.</p>
                {canEdit&&<button type="button" onClick={()=>void retryReviewedApplications()} disabled={mappingBusy} className="mt-2 rounded-lg border border-amber-400 bg-white px-3 py-2 font-semibold disabled:opacity-50">Retry reviewed membership invoices</button>}
              </div>}

              {mappingVersions.length > 0 && <MappingHistory versions={mappingVersions} />}

              {latestDraftMapping && canEdit && (
                <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm leading-relaxed text-amber-950">
                  <p className="text-base font-semibold">Approve version {latestDraftMapping.version}</p>
                  <p className="mt-1">
                    Review the saved settings above with your bookkeeper or authorised administrator.
                    Approval locks this snapshot. The saved settings must still match at approval.
                    After approval, retry held transactions from their review queue.
                  </p>
                  <label className="mt-3 block font-semibold">
                    Written approval record (at least 10 characters)
                    <textarea
                      value={mappingApprovalNote}
                      onChange={event => setMappingApprovalNote(event.target.value)}
                      rows={2}
                      placeholder="Name, date and approval reference"
                      className="mt-1 min-h-11 w-full rounded-lg border border-amber-300 bg-white px-3 py-2 font-normal text-gray-950"
                    />
                  </label>
                  <label className="mt-3 block font-semibold">
                    Type APPROVE XERO MAPPING {latestDraftMapping.version}
                    <input
                      value={mappingConfirmation}
                      onChange={event => setMappingConfirmation(event.target.value)}
                      className="mt-1 min-h-11 w-full rounded-lg border border-amber-300 bg-white px-3 py-2 font-normal text-gray-950"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={approveMapping}
                    disabled={
                      dirty || mappingBusy || reviewLoading || Boolean(reviewError) ||
                      mappingApprovalNote.trim().length < 10 ||
                      mappingConfirmation.toUpperCase() !== `APPROVE XERO MAPPING ${latestDraftMapping.version}`
                    }
                    className="mt-3 min-h-11 rounded-lg bg-amber-700 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-800 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Approve and lock this version
                  </button>
                </div>
              )}
            </div>
          </IntegrationGroup>
        )}

        <IntegrationGroup id={XERO_SYNC_QUEUE_ID} title="Xero sync queue" description="Check pending transfers and retry failed items"
          initialOpen={queueLinked} onOpen={() => setQueueOpened(true)}>
          {queueOpened && (
            <Suspense fallback={<PortalSectionLoader message="Opening Xero sync queue" />}>
              <fieldset className="min-w-0" disabled={!canEdit}>
                <XeroSyncQueueCard />
              </fieldset>
            </Suspense>
          )}
        </IntegrationGroup>
        {!showConnection && (
          <IntegrationGroup title="Connection" description="Linked organisation and disconnect options">
            {connection}
          </IntegrationGroup>
        )}
      </fieldset>

      {showAccountTools && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4">
          <div role="dialog" aria-label="Create Xero accounts" aria-modal="true" className="max-h-[90dvh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-gray-200 px-6 py-5">
              <div>
                <h4 className="text-lg font-semibold text-gray-900">Create Xero accounts</h4>
                <p className="mt-1 text-sm text-gray-600">
                  Check for an existing account before creating one. These changes are saved in Xero.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAccountTools(false)}
                className="rounded-md p-2 text-gray-500 transition hover:bg-gray-100 hover:text-gray-700"
                aria-label="Close account options"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid gap-2 px-4 py-4 sm:px-6 md:grid-cols-2">
              <button
                type="button"
                onClick={createStripeClearingAccount}
                disabled={!connected || !canEdit || creatingStripeAccount}
                className="inline-flex min-h-12 items-center gap-3 rounded-lg border border-gray-200 px-4 py-3 text-left text-sm font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-50 dark:border-slate-700 dark:text-blue-300"
              >
                {creatingStripeAccount ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                Make Stripe clearing account
              </button>
              <button
                type="button"
                onClick={createPrepaidClearingAccount}
                disabled={!connected || !canEdit || creatingPrepaidAccount}
                className="inline-flex min-h-12 items-center gap-3 rounded-lg border border-gray-200 px-4 py-3 text-left text-sm font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-50 dark:border-slate-700 dark:text-blue-300"
              >
                {creatingPrepaidAccount ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                Make Prepaid payment clearing account
              </button>
              <button
                type="button"
                onClick={createVoucherLiabilityAccount}
                disabled={!connected || !canEdit || creatingVoucherLiabilityAccount}
                className="inline-flex min-h-12 items-center gap-3 rounded-lg border border-gray-200 px-4 py-3 text-left text-sm font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-50 dark:border-slate-700 dark:text-blue-300"
              >
                {creatingVoucherLiabilityAccount ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                Make Gift voucher liability account
              </button>
              <button
                type="button"
                onClick={createPrepaidLiabilityAccount}
                disabled={!connected || !canEdit || creatingPrepaidLiabilityAccount}
                className="inline-flex min-h-12 items-center gap-3 rounded-lg border border-gray-200 px-4 py-3 text-left text-sm font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-50 dark:border-slate-700 dark:text-blue-300"
              >
                {creatingPrepaidLiabilityAccount ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                Make Member prepaid liability account
              </button>
              <button
                type="button"
                onClick={createStripeFeeExpenseAccount}
                disabled={!connected || !canEdit || creatingStripeFeeAccount}
                className="inline-flex min-h-12 items-center gap-3 rounded-lg border border-gray-200 px-4 py-3 text-left text-sm font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-50 dark:border-slate-700 dark:text-blue-300"
              >
                {creatingStripeFeeAccount ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                Make Stripe fees account
              </button>
            </div>

            <div className="flex justify-end border-t border-gray-200 px-6 py-4">
              <button
                type="button"
                onClick={() => setShowAccountTools(false)}
                className="rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
  const connectionMode = xeroStatus?.connectionMode === 'inventory_only' ? 'View only'
    : xeroStatus?.connectionMode === 'draft_only' ? 'Drafts only'
    : xeroStatus?.postingEnabled ? 'Posting enabled' : 'Posting paused';
  return {
    status: xeroLoading ? 'Checking…' : statusLabel,
    description: connected ? `Accounting · ${xeroStatus?.tenantName || 'Club account'} · ${connectionMode}` : 'Accounting, invoices and prepaid credit',
    ready: connected && !xeroLoading && !reconnectRequired && !pendingConnection,
    attention: Boolean(statusLoadError || reconnectRequired || pendingConnection || (xeroLoaded && !connected && !configured)),
    busy: xeroLoading || reviewLoading || saving || savingVoucherSync || confirmingTenant || mappingBusy ||
      creatingStripeAccount || creatingPrepaidAccount || creatingVoucherLiabilityAccount ||
      creatingPrepaidLiabilityAccount || creatingStripeFeeAccount,
    refresh: loadXeroStatus,
    dirty,
    details,
  };
};
