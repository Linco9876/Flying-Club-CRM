import { XeroSettingHelp, XeroSetupGuide } from './XeroSetupHelp';
import { clearXeroReadCache, readXeroReference } from '../../lib/xeroReadCache';
import { SearchableSelect } from '../common/SearchableSelect';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ExternalLink, FileText, Loader2, RefreshCw, Settings2, Sparkles, Unlink, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../../lib/supabase';
import { getSupabaseFunctionErrorMessage } from '../../lib/supabaseFunctionErrors';
import {
  hasSelectedActiveXeroBankAccount,
  isActiveXeroBankAccount,
} from '../../utils/xeroAccountRules';
import { requestFinancialProviderRefresh } from '../../context/financialProviderState';
import { useLatestEffect } from '../../hooks/useLatestEffect';

interface XeroIntegrationCardProps {
  canEdit: boolean;
  onFormChange?: () => void;
}

interface XeroSyncSettings {
  create_contacts?: boolean;
  sync_flight_charges?: boolean;
  sync_account_topups?: boolean;
  sync_gift_vouchers?: boolean;
  default_sync_mode?: string;
  default_invoice_status?: string;
  revenue_account_code?: string | null;
  topup_account_code?: string | null;
  topup_receipt_account_code?: string | null;
  voucher_account_code?: string | null;
  voucher_revenue_account_code?: string | null;
  tax_type?: string | null;
  stripe_payment_account_code?: string | null;
  prepaid_payment_account_code?: string | null;
  stripe_fee_expense_account_code?: string | null;
  auto_queue_flight_invoices?: boolean;
  auto_apply_verified_payments?: boolean;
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
  syncFlightCharges: boolean;
  syncAccountTopups: boolean;
  syncGiftVouchers: boolean;
  defaultSyncMode: string;
  defaultInvoiceStatus: string;
  revenueAccountCode: string;
  topupAccountCode: string;
  topupReceiptAccountCode: string;
  voucherAccountCode: string;
  voucherRevenueAccountCode: string;
  taxType: string;
  stripePaymentAccountCode: string;
  prepaidPaymentAccountCode: string;
  stripeFeeExpenseAccountCode: string;
  autoQueueFlightInvoices: boolean;
  autoApplyVerifiedPayments: boolean;
}

interface XeroMappingVersion {
  id: string;
  version: number;
  status: 'draft' | 'approved' | 'retired';
  effective_from: string | null;
  approval_note: string | null;
  xero_mapping_entries?: Array<{
    purpose: string;
    metadata?: {config?: {itemCode?:string};source?:string};
    xero_object_id: string;
    xero_code: string | null;
    xero_name: string | null;
    tax_type: string | null;
    impact_preview: {
      grossAmount?: number;
      netAmount?: number;
      gstAmount?: number;
    };
  }>;
}

interface AccountingReviewRow {
  key:string; label:string; source:string; required:boolean; state:string;
  config:{accountCode:string;accountId:string;accountType:string;itemCode:string;taxType:string;voucherRevenueAccountCode?:string;stripe_payment_account_code?:string}; issues:string[];
}

const defaultForm: XeroSettingsForm = {
  createContacts: true,
  syncFlightCharges: false,
  syncAccountTopups: false,
  syncGiftVouchers: false,
  defaultSyncMode: 'manual-review',
  defaultInvoiceStatus: 'DRAFT',
  revenueAccountCode: '',
  topupAccountCode: '',
  topupReceiptAccountCode: '',
  voucherAccountCode: '',
  voucherRevenueAccountCode: '',
  taxType: '',
  stripePaymentAccountCode: '',
  prepaidPaymentAccountCode: '',
  stripeFeeExpenseAccountCode: '',
  autoQueueFlightInvoices: false,
  autoApplyVerifiedPayments: false,
};

const fromStatus = (status?: XeroStatus | null): XeroSettingsForm => ({
  createContacts: status?.syncSettings?.create_contacts ?? true,
  syncFlightCharges: status?.syncSettings?.sync_flight_charges ?? false,
  syncAccountTopups: status?.syncSettings?.sync_account_topups ?? false,
  syncGiftVouchers: status?.syncSettings?.sync_gift_vouchers ?? false,
  defaultSyncMode: status?.syncSettings?.default_sync_mode || 'manual-review',
  defaultInvoiceStatus: status?.syncSettings?.default_invoice_status || 'DRAFT',
  revenueAccountCode: status?.syncSettings?.revenue_account_code || '',
  topupAccountCode: status?.syncSettings?.topup_account_code || '',
  topupReceiptAccountCode: status?.syncSettings?.topup_receipt_account_code || '',
  voucherAccountCode: status?.syncSettings?.voucher_account_code || '',
  voucherRevenueAccountCode: status?.syncSettings?.voucher_revenue_account_code || '',
  taxType: status?.syncSettings?.tax_type || '',
  stripePaymentAccountCode: status?.syncSettings?.stripe_payment_account_code || '',
  prepaidPaymentAccountCode: status?.syncSettings?.prepaid_payment_account_code || '',
  stripeFeeExpenseAccountCode: status?.syncSettings?.stripe_fee_expense_account_code || '',
  autoQueueFlightInvoices: status?.syncSettings?.auto_queue_flight_invoices ?? false,
  autoApplyVerifiedPayments: status?.syncSettings?.auto_apply_verified_payments ?? false,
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

export const XeroIntegrationCard: React.FC<XeroIntegrationCardProps> = ({ canEdit, onFormChange }) => {
  const [xeroStatus, setXeroStatus] = useState<XeroStatus | null>(null);
  const [xeroLoading, setXeroLoading] = useState(true);
  const [xeroLoaded, setXeroLoaded] = useState(false);
  const [statusLoadError, setStatusLoadError] = useState<string | null>(null);
  const [, setSaving] = useState(false);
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
  const [reviewError,setReviewError]=useState('');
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
      setStatusLoadError(error?.message || 'Failed to load Xero connection');
      setXeroStatus(null);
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
      loadXeroStatus();
      requestFinancialProviderRefresh();
    } else if (result === 'select') {
      toast('Select and confirm the exact Xero organisation below. Posting will remain disabled.');
      loadXeroStatus();
    } else {
      toast.error(params.get('xero_error') || 'Xero could not be linked');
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
    loadAccounts();
  }, [connected, loadAccounts]);

  const loadMappingVersions = useCallback(async () => {
    if (!connected) return;
    const { data, error } = await supabase.functions.invoke<{ versions?: XeroMappingVersion[];review?:AccountingReviewRow[];heldApplications?:number }>('xero-sync', {
      body: { action: 'list-mapping-versions' },
    });
    if (error) {setReviewError('Could not load accounting settings. Refresh to try again.');throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to load Xero mappings'));}
    setReviewError('');setAccountingReview(data?.review||[]);setHeldApplications(data?.heldApplications||0);
    setMappingVersions(data?.versions || []);
  }, [connected]);

  useEffect(() => {
    if (connected) {
      loadMappingVersions().catch(error => console.error('Error loading Xero mappings:', error));
    } else {
      setMappingVersions([]);
    }
  }, [connected, loadMappingVersions]);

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
      if (!data?.url) throw new Error(data?.error || 'Xero did not return a link URL');
      window.location.href = data.url;
    } catch (error: any) {
      console.error('Error starting Xero connection:', error);
      toast.error(error?.message || 'Failed to start Xero connection');
    } finally {
      setXeroLoading(false);
    }
  };

  const disconnectXero = async () => {
    if (!canEdit || !window.confirm('Disconnect Xero from the CRM? Existing CRM billing records remain, but syncing to Xero will stop.')) return;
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
        body: { action: 'save-mapping-draft',includeOptional:includeOptionalReview },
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
    if (
      form.syncAccountTopups &&
      !hasSelectedActiveXeroBankAccount(accounts, form.topupReceiptAccountCode)
    ) {
      const message = 'Select an existing active Xero bank account for member top-up receipts.';
      toast.error(message);
      throw new Error(message);
    }
    setSaving(true);
    try {
      const { data, error } = await supabase.functions.invoke<XeroStatus>('xero-connect', {
        body: { action: 'save-settings', settings: form },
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
  const statusLabel = reconnectRequired
    ? 'Reconnect required'
    : connected
    ? 'Xero is connected'
    : statusLoadError
      ? 'Could not confirm'
      : configured
        ? 'Ready to connect'
        : 'Setup needed';
  const statusDetail = reconnectRequired
    ? `Xero is connected, but the CRM is missing permission for ${missingScopes.join(', ')}. Reconnect Xero to allow prepaid credits, voucher accounting and other transactions to sync.`
    : connected
    ? `Linked to ${xeroStatus?.tenantName || 'a Xero organisation'}. Billing sync can be configured here before invoice posting is enabled.`
    : statusLoadError
      ? `The CRM could not confirm the live Xero status right now. ${statusLoadError}`
      : configured
        ? 'Connect the club Xero organisation to prepare contact and invoice syncing.'
        : 'A one-time technical setup is needed. Ask your portal administrator to configure the existing Xero app, then return here to connect.';

  const syncModeLabel = useMemo(() => {
    if (form.defaultSyncMode === 'auto-approved') return 'Create approved invoices';
    if (form.defaultSyncMode === 'auto-draft') return 'Create draft invoices';
    return 'Manual review before sync';
  }, [form.defaultSyncMode]);

  if (!xeroLoaded) {
    return (
      <section className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="flex items-center gap-3 p-5 text-gray-600">
          <Loader2 className="h-5 w-5 animate-spin text-blue-600" />
          <div>
            <h3 className="text-lg font-semibold text-gray-900">Xero accounting</h3>
            <p className="text-sm text-gray-500">Loading integration status...</p>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
      <div className="p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex items-start gap-4">
            <div className={`flex h-12 w-12 flex-none items-center justify-center rounded-xl ${reconnectRequired ? 'bg-amber-100 text-amber-700' : connected ? 'bg-green-100 text-green-700' : 'bg-sky-100 text-sky-700'}`}>
              <FileText className="h-6 w-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-lg font-semibold text-gray-900">Xero accounting</h3>
                <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${
                  reconnectRequired
                    ? 'bg-amber-100 text-amber-800'
                    : connected
                    ? 'bg-green-100 text-green-800'
                    : statusLoadError
                      ? 'bg-rose-100 text-rose-800'
                      : configured
                        ? 'bg-blue-100 text-blue-800'
                        : 'bg-amber-100 text-amber-800'
                }`}>
                  {statusLabel}
                </span>
              </div>
              <p className="mt-1 max-w-2xl text-sm text-gray-600">{statusDetail}</p>
              {connected && (
                <div className="mt-2 space-y-1 text-xs text-gray-500">
                  {xeroStatus?.connectedAt && <p>Connected {new Date(xeroStatus.connectedAt).toLocaleDateString()}.</p>}
                  {xeroStatus?.tenantId && <details><summary className="cursor-pointer">Technical connection details</summary><p className="mt-1 break-all">Organisation reference: {xeroStatus.tenantId}</p></details>}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {connected ? (
              canEdit && reconnectRequired ? (
                <button
                  type="button"
                  onClick={connectXero}
                  disabled={xeroLoading || Boolean(statusLoadError) || Boolean(xeroStatus) && !configured}
                  className="inline-flex items-center gap-2 rounded-md bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {xeroLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ExternalLink className="h-4 w-4" />}
                  Reconnect Xero
                </button>
              ) : canEdit && (
                <button
                  type="button"
                  onClick={disconnectXero}
                  disabled={xeroLoading}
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
                  onClick={connectXero}
                  disabled={xeroLoading || Boolean(statusLoadError) || Boolean(xeroStatus) && !configured}
                  className="inline-flex items-center gap-2 rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {xeroLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ExternalLink className="h-4 w-4" />}
                  Connect Xero
                </button>
              )
            )}
          </div>
        </div>

        <XeroSetupGuide connected={connected} />

        <div className="mt-5 grid gap-3 md:grid-cols-3">
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
            <p className="flex items-center gap-2 text-sm font-semibold text-gray-900">
              <CheckCircle2 className="h-4 w-4 text-green-600" />
              Contacts
            </p>
            <p className="mt-1 text-xs text-gray-500">A contact is the customer record that holds a person’s invoices and credit in Xero.</p>
          </div>
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
            <p className="flex items-center gap-2 text-sm font-semibold text-gray-900">
              <CheckCircle2 className="h-4 w-4 text-green-600" />
              Invoices
            </p>
            <p className="mt-1 text-xs text-gray-500">Flight charges become invoices. Top-ups and voucher sales follow their own receipt and credit workflows.</p>
          </div>
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
            <p className="flex items-center gap-2 text-sm font-semibold text-gray-900">
              <Settings2 className="h-4 w-4 text-blue-600" />
              {syncModeLabel}
            </p>
            <p className="mt-1 text-xs text-gray-500">Sending means creating or updating a record in Xero. Review the choices below before enabling it.</p>
          </div>
        </div>

        {xeroStatus && !statusLoadError && !configured && (
          <div className="mt-5 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            <p className="font-semibold">Xero is not ready yet.</p>
            <p className="mt-1">Ask your portal administrator to check the existing Xero app first. Do not create a second app just because this message appears.</p>
            <details className="mt-3"><summary className="cursor-pointer font-semibold">Technical setup instructions for the administrator</summary><p className="mt-2">In the existing Xero app, register the callback URL below. Store its XERO_CLIENT_ID and XERO_CLIENT_SECRET in Supabase Edge Function secrets, then refresh this status. Never paste the secret into a member profile or email.</p><p className="mt-2 break-all rounded bg-white/70 px-2 py-1 font-mono text-xs">{xeroStatus.callbackUrl}</p></details>
          </div>
        )}

        {statusLoadError && (
          <div className="mt-5 rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
            <p className="font-semibold">Xero status could not be confirmed.</p>
            <p className="mt-1">{statusLoadError}</p>
            <p className="mt-2 text-xs text-rose-700">This does not automatically mean the Xero app is missing. It usually means the live status check failed and should be retried.</p>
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
                  disabled={confirmingTenant || tenantConfirmation.toUpperCase() !== requiredTenantConfirmation}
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
              The connection needs permission to access additional Xero features, such as existing member credits.
              Click <span className="font-semibold">Reconnect Xero</span>, approve the permissions, then retry any failed Xero sync item. The authorising Xero user also needs Reports access for gift voucher journals.
            </p>
            <details className="mt-2 text-xs"><summary className="cursor-pointer">Technical permission details</summary><p>{missingScopes.join(', ')}</p></details>
          </div>
        )}

        <div className="mt-6 rounded-xl border border-gray-200 bg-gray-50 p-4">
          <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h4 className="text-sm font-semibold text-gray-900">Transaction settings — prepare before enabling billing</h4>
              <p className="text-xs text-gray-500">Choose what the portal should prepare for Xero. Disabled switches are locked by the connection safety mode. Account choices can be prepared now; they do not enable billing.</p>
            </div>
            <div className="mt-3 flex flex-wrap gap-2 sm:mt-0">
              <button
                type="button"
                onClick={() => void loadAccounts(true)}
                disabled={!connected || accountsLoading}
                className="inline-flex items-center justify-center gap-2 rounded-md border border-gray-200 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {accountsLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                {accounts.length > 0 ? 'Refresh Xero accounts' : 'Load Xero accounts'}
              </button>
              {canEdit && connected && !xeroStatus?.contained && (
                <button
                  type="button"
                  onClick={() => setShowAccountTools(true)}
                  className="inline-flex items-center justify-center gap-2 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm font-medium text-blue-700 hover:bg-blue-100"
                >
                  <Sparkles className="h-4 w-4" />
                  Account setup tools
                </button>
              )}
            </div>
          </div>

          <div className="mt-4 rounded-lg border border-blue-100 bg-blue-50 px-3 py-3 text-xs text-blue-900">
            <p className="font-semibold">Recommended setup</p>
            <p className="mt-1">Use existing Xero accounts where possible. Income means money earned; unused credit and vouchers are money still owed in services; clearing accounts help match payments to bank deposits. Unsure which to choose? Leave it unchanged and ask your bookkeeper.</p>
          </div>

          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <label className="flex items-start gap-3 rounded-lg border border-gray-200 bg-white p-3">
              <input
                type="checkbox"
                checked={form.createContacts}
                disabled={!canEdit || xeroStatus?.contained}
                onChange={event => updateForm('createContacts', event.target.checked)}
                className="mt-1 h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 disabled:opacity-50"
              />
              <span>
                <span className="block text-sm font-medium text-gray-900">Create Xero contacts for members</span>
                <span className="block text-xs text-gray-500">Use the member profile as the source for customer details.</span>
              </span>
            </label>

            <label className="flex items-start gap-3 rounded-lg border border-gray-200 bg-white p-3">
              <input
                type="checkbox"
                checked={form.syncFlightCharges}
                disabled={!canEdit || xeroStatus?.contained}
                onChange={event => updateForm('syncFlightCharges', event.target.checked)}
                className="mt-1 h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 disabled:opacity-50"
              />
              <span>
                <span className="block text-sm font-medium text-gray-900">Prepare flight charges for Xero invoices</span>
                <span className="block text-xs text-gray-500">Aircraft hire, instruction and other flight charges can become invoice lines.</span>
              </span>
            </label>

            <label className="flex items-start gap-3 rounded-lg border border-gray-200 bg-white p-3">
              <input
                type="checkbox"
                checked={form.syncAccountTopups}
                disabled={!canEdit || xeroStatus?.contained}
                onChange={event => updateForm('syncAccountTopups', event.target.checked)}
                className="mt-1 h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 disabled:opacity-50"
              />
              <span>
                <span className="block text-sm font-medium text-gray-900">Include account top-ups</span>
                <span className="block text-xs text-gray-500">Queue approved pilot account top-ups for Xero once account mapping is ready.</span>
              </span>
            </label>

            <label className="flex items-start gap-3 rounded-lg border border-gray-200 bg-white p-3">
              <input
                type="checkbox"
                checked={form.syncGiftVouchers}
                disabled={!canEdit || savingVoucherSync || Boolean(statusLoadError) ||
                  (!form.syncGiftVouchers && (xeroStatus?.contained || !xeroStatus?.postingEnabled))}
                onChange={event => void toggleVoucherSync(event.target.checked)}
                className="mt-1 h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 disabled:opacity-50"
              />
              <span>
                <span className="block text-sm font-medium text-gray-900">Include gift vouchers</span>
                <span className="block text-xs text-gray-500">Post new live Stripe voucher sales to liability and recognise revenue when the flight is logged. Save and approve the voucher accounts and GST treatment before enabling.</span>
              </span>
            </label>

            <label className="flex items-start gap-3 rounded-lg border border-gray-200 bg-white p-3">
              <input
                type="checkbox"
                checked={form.autoQueueFlightInvoices}
                disabled={!canEdit || xeroStatus?.contained}
                onChange={event => updateForm('autoQueueFlightInvoices', event.target.checked)}
                className="mt-1 h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 disabled:opacity-50"
              />
              <span>
                <span className="block text-sm font-medium text-gray-900">Queue logged flights for Xero</span>
                <span className="block text-xs text-gray-500">New billable flight logs can be queued for invoice review.</span>
              </span>
            </label>

            <label className="flex items-start gap-3 rounded-lg border border-gray-200 bg-white p-3">
              <input
                type="checkbox"
                checked={form.autoApplyVerifiedPayments}
                disabled={!canEdit || xeroStatus?.contained}
                onChange={event => updateForm('autoApplyVerifiedPayments', event.target.checked)}
                className="mt-1 h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 disabled:opacity-50"
              />
              <span>
                <span className="block text-sm font-medium text-gray-900">Apply verified payments to Xero invoices</span>
                <span className="block text-xs text-gray-500">Matches confirmed payments to invoices. This can mark invoices paid when billing is enabled; it is separate from creating an invoice.</span>
              </span>
            </label>
          </div>

          <div className="mt-4 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            <div>
              <label htmlFor="xero-how-transactions-are-sent" className="mb-1 block text-sm font-semibold text-gray-800">How transactions are sent</label>
              <XeroSettingHelp label="How transactions are sent">Manual review keeps a person in control of sending prepared transactions. Automatic modes are for later, after testing. This setting does not override the portal billing or Xero posting switches.</XeroSettingHelp>
              <SearchableSelect id="xero-how-transactions-are-sent"
                value={form.defaultSyncMode}
                disabled={!canEdit || xeroStatus?.contained}
                onChange={event => updateForm('defaultSyncMode', event.target.value)}
                className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
              >
                <option value="manual-review">Manual review before sync</option>
                <option value="auto-draft">Auto-create draft invoices</option>
                <option value="auto-approved">Auto-create approved invoices</option>
              </SearchableSelect>
            </div>

            <div>
              <label htmlFor="xero-how-new-invoices-start" className="mb-1 block text-sm font-semibold text-gray-800">How new invoices start</label>
              <XeroSettingHelp label="How new invoices start">Draft: check and approve in Xero before payment can be applied. Awaiting approval: ready for an approver. Approved: a live amount owed by the customer. Start with Draft while testing.</XeroSettingHelp>
              <SearchableSelect id="xero-how-new-invoices-start"
                value={form.defaultInvoiceStatus}
                disabled={!canEdit || xeroStatus?.contained}
                onChange={event => updateForm('defaultInvoiceStatus', event.target.value)}
                className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
              >
                <option value="DRAFT">Draft</option>
                <option value="SUBMITTED">Awaiting approval</option>
                <option value="AUTHORISED">Approved</option>
              </SearchableSelect>
            </div>

            <div>
              <label htmlFor="xero-gst-code-bookkeeper-setting" className="mb-1 block text-sm font-semibold text-gray-800">GST code (bookkeeper setting)</label>
              <XeroSettingHelp label="GST code (bookkeeper setting)">This is Xero’s exact tax code, not a percentage. Leave blank to use the selected account’s default tax treatment. Prices include any applicable GST; this does not add GST on top. Ask your bookkeeper before overriding it.</XeroSettingHelp>
              <input id="xero-gst-code-bookkeeper-setting"
                value={form.taxType}
                disabled={!canEdit}
                onChange={event => updateForm('taxType', event.target.value)}
                placeholder="Leave blank for the account default"
                className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
              />
              <p className="mt-1 text-xs text-gray-500">Portal prices are sent to Xero as tax inclusive. This tax type determines how Xero extracts GST; it does not add tax on top.</p>
            </div>

            <div>
              <label htmlFor="xero-flight-income-account" className="mb-1 block text-sm font-semibold text-gray-800">Flight income account</label>
              <XeroSettingHelp label="Flight income account">Where flight and ground-session earnings are recorded. Choose the club’s existing income category. A payment type with its own account mapping takes priority over this default.</XeroSettingHelp>
              <SearchableSelect id="xero-flight-income-account"
                value={form.revenueAccountCode}
                disabled={!canEdit}
                onChange={event => updateForm('revenueAccountCode', event.target.value)}
                className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
              >
                <option value="">Select income account</option>
                {incomeAccounts.map(account => (
                  <option key={account.accountId} value={account.code}>
                    {account.code} · {account.name}
                  </option>
                ))}
              </SearchableSelect>
            </div>

            <div>
              <label htmlFor="xero-unused-member-credit" className="mb-1 block text-sm font-semibold text-gray-800">Unused member credit</label>
              <XeroSettingHelp label="Unused member credit">A liability means money the club still owes in services or refunds. This category holds prepaid value before it is used. It is not income from a flight and is separate from the bank receiving the money. Confirm the existing credit setup with your bookkeeper.</XeroSettingHelp>
              <SearchableSelect id="xero-unused-member-credit"
                value={form.topupAccountCode}
                disabled={!canEdit}
                onChange={event => updateForm('topupAccountCode', event.target.value)}
                className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
              >
                <option value="">Select liability account</option>
                {allActiveAccounts.map(account => (
                  <option key={account.accountId} value={account.code}>
                    {account.code} · {account.name}
                  </option>
                ))}
              </SearchableSelect>
            </div>

            <div>
              <label htmlFor="xero-bank-account-receiving-top-ups" className="mb-1 block text-sm font-semibold text-gray-800">Bank account receiving top-ups</label>
              <XeroSettingHelp label="Bank account receiving top-ups">Choose the existing Xero bank account used to record member top-up receipts. This records where the money arrived; selecting it does not transfer money. Ask your bookkeeper which account matches the payment process.</XeroSettingHelp>
              <SearchableSelect id="xero-bank-account-receiving-top-ups"
                value={form.topupReceiptAccountCode}
                disabled={!canEdit}
                onChange={event => updateForm('topupReceiptAccountCode', event.target.value)}
                className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
              >
                <option value="">Select an existing bank account</option>
                {bankAccounts.map(account => (
                  <option key={`${account.accountId}-receipt`} value={account.code}>
                    {account.code} · {account.name}
                  </option>
                ))}
              </SearchableSelect>
              <p className="mt-1 text-xs text-gray-500">
                Required for top-up syncing. Choose an existing Xero bank account, such as 605 Operating Account.
              </p>
              {form.syncAccountTopups && !hasSelectedActiveXeroBankAccount(accounts, form.topupReceiptAccountCode) && (
                <p className="mt-1 text-xs font-medium text-amber-700">
                  Select an active bank account before saving.
                </p>
              )}
            </div>

            <div>
              <label htmlFor="xero-unused-gift-voucher-value" className="mb-1 block text-sm font-semibold text-gray-800">Unused gift voucher value</label>
              <XeroSettingHelp label="Unused gift voucher value">Holds the value of paid vouchers until the flight is flown. Redemption moves the value into income without a second invoice. Existing Wix vouchers need their original payments reconciled before import so sales are not counted twice.</XeroSettingHelp>
              <SearchableSelect id="xero-unused-gift-voucher-value"
                value={form.voucherAccountCode}
                disabled={!canEdit}
                onChange={event => updateForm('voucherAccountCode', event.target.value)}
                className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
              >
                <option value="">Select liability account</option>
                {allActiveAccounts.map(account => (
                  <option key={account.accountId} value={account.code}>
                    {account.code} · {account.name}
                  </option>
                ))}
              </SearchableSelect>
            </div>

            <div>
              <label htmlFor="xero-voucher-redemption-income" className="mb-1 block text-sm font-semibold text-gray-800">Voucher redemption income</label>
              <SearchableSelect id="xero-voucher-redemption-income"
                value={form.voucherRevenueAccountCode}
                disabled={!canEdit}
                onChange={event => updateForm('voucherRevenueAccountCode', event.target.value)}
                className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
              >
                <option value="">Select voucher income account</option>
                {incomeAccounts.map(account => (
                  <option key={account.accountId} value={account.code}>
                    {account.code} · {account.name}
                  </option>
                ))}
              </SearchableSelect>
            </div>

            <div>
              <label htmlFor="xero-card-payments-waiting-for-payout" className="mb-1 block text-sm font-semibold text-gray-800">Card payments waiting for payout</label>
              <XeroSettingHelp label="Card payments waiting for payout">A clearing account temporarily tracks payments collected by Stripe before they reach the club bank account. Your bookkeeper matches Stripe payouts and fees against it. Use the dedicated Stripe account, not Tyro or Square.</XeroSettingHelp>
              <SearchableSelect id="xero-card-payments-waiting-for-payout"
                value={form.stripePaymentAccountCode}
                disabled={!canEdit}
                onChange={event => updateForm('stripePaymentAccountCode', event.target.value)}
                className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
              >
                <option value="">Select payments-enabled account</option>
                {paymentAccounts.map(account => (
                  <option key={account.accountId} value={account.code}>
                    {account.code} · {account.name}
                  </option>
                ))}
              </SearchableSelect>
            </div>

            <div>
              <label htmlFor="xero-prepaid-payment-matching-account" className="mb-1 block text-sm font-semibold text-gray-800">Prepaid payment matching account</label>
              <XeroSettingHelp label="Prepaid payment matching account">Used by payment flows that require a clearing account. Existing Xero overpayments and prepayments are applied directly to invoices; this setting does not create new member credit. Ask your bookkeeper before choosing or creating an account.</XeroSettingHelp>
              <SearchableSelect id="xero-prepaid-payment-matching-account"
                value={form.prepaidPaymentAccountCode}
                disabled={!canEdit}
                onChange={event => updateForm('prepaidPaymentAccountCode', event.target.value)}
                className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
              >
                <option value="">Select payments-enabled account</option>
                {paymentAccounts.map(account => (
                  <option key={account.accountId} value={account.code}>
                    {account.code} · {account.name}
                  </option>
                ))}
              </SearchableSelect>
            </div>

            <div>
              <label htmlFor="xero-stripe-processing-fees" className="mb-1 block text-sm font-semibold text-gray-800">Stripe processing fees</label>
              <XeroSettingHelp label="Stripe processing fees">Where Stripe transaction fees are recorded as a cost to the club. Keep fees separate from flight income so the full customer payment and the smaller bank payout can be matched.</XeroSettingHelp>
              <SearchableSelect id="xero-stripe-processing-fees"
                value={form.stripeFeeExpenseAccountCode}
                disabled={!canEdit}
                onChange={event => updateForm('stripeFeeExpenseAccountCode', event.target.value)}
                className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
              >
                <option value="">Select expense account</option>
                {expenseAccounts.map(account => (
                  <option key={account.accountId} value={account.code}>
                    {account.code} · {account.name}
                  </option>
                ))}
              </SearchableSelect>
            </div>
          </div>
        </div>

        {connected && (
          <div className="mt-6 rounded-xl border border-indigo-200 bg-indigo-50/60 p-4">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <h4 className="text-sm font-semibold text-gray-950">Review and approve accounting settings</h4>
                <p className="mt-1 max-w-2xl text-xs text-gray-600">
                  Review the saved accounts, item codes and GST used by the portal. Edit them in the source settings, then refresh here.
                  Changed settings hold affected new transactions until approved. Approval does not enable billing or alter existing invoices.
                </p>
              </div>
              <button
                type="button"
                onClick={() => loadMappingVersions().catch(error => toast.error(error.message))}
                disabled={mappingBusy}
                className="inline-flex items-center gap-2 rounded-md border border-indigo-200 bg-white px-3 py-2 text-xs font-medium text-indigo-700 hover:bg-indigo-50 disabled:opacity-50"
              >
                <RefreshCw className={`h-4 w-4 ${mappingBusy ? 'animate-spin' : ''}`} />
                Refresh review
              </button>
            </div>

            {reviewError && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">{reviewError}</p>}
            <p className="mt-3 text-xs text-gray-600">Only enabled workflows are required. Optional workflows are hidden below and do not block approval.</p>
            <label className="mt-3 flex items-center gap-2 text-xs text-gray-700"><input type="checkbox" checked={includeOptionalReview} onChange={event=>setIncludeOptionalReview(event.target.checked)} />Show and include optional workflows in this review</label>
            <div className="mt-4 grid gap-3 md:grid-cols-2">
              {accountingReview.filter(row=>row.required||includeOptionalReview).sort((a,b)=>Number(b.required)-Number(a.required)).map(row=>(
                <div key={row.key} className="min-w-0 rounded-lg border border-gray-200 bg-white p-3 text-sm">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <h5 className="font-semibold text-gray-900">{row.label}</h5>
                    <span className={`rounded-full px-2 py-1 text-xs font-medium ${row.state==='Approved'?'bg-green-50 text-green-800':'bg-amber-50 text-amber-900'}`}>{row.state}</span>
                  </div>
                  <p className="mt-1 text-xs text-gray-500">{row.required?'Required for an enabled workflow':'Optional / used only when this workflow runs'}</p>
                  <dl className="mt-3 space-y-1 break-words text-xs text-gray-700">
                    <div><dt className="inline font-semibold">Account: </dt><dd className="inline">{row.config.accountCode||'Not configured'} · {accounts.find(a=>a.accountId===row.config.accountId)?.name||row.config.accountType||'Unknown'}</dd></div>
                    <div><dt className="inline font-semibold">Item: </dt><dd className="inline">{row.config.itemCode||'No item code used'}</dd></div>
                    <div><dt className="inline font-semibold">GST: </dt><dd className="inline">{({OUTPUT:'GST on income (OUTPUT)',BASEXCLUDED:'BAS excluded (BASEXCLUDED)',NONE:'No GST (NONE)',EXEMPTOUTPUT:'GST-free income (EXEMPTOUTPUT)'} as Record<string,string>)[row.config.taxType]||row.config.taxType||'Not configured'}</dd></div>
                    {row.key === 'voucher' && row.config.voucherRevenueAccountCode && (
                      <>
                        <div><dt className="inline font-semibold">Stripe clearing: </dt><dd className="inline">{row.config.stripe_payment_account_code || 'Choose a clearing bank account'}</dd></div>
                        <div><dt className="inline font-semibold">Redemption income: </dt><dd className="inline">{row.config.voucherRevenueAccountCode}</dd></div>
                        <div><dt className="inline font-semibold">Journal treatment: </dt><dd className="inline">No GST on the receipt or redemption journal.</dd></div>
                      </>
                    )}
                    <div><dt className="inline font-semibold">Change in: </dt><dd className="inline">{row.source}</dd></div>
                  </dl>
                  {row.issues.map(issue=><p key={issue} className="mt-2 text-xs text-amber-900">{issue}</p>)}
                </div>
              ))}
            </div>

            {canEdit && (
              <button
                type="button"
                onClick={saveMappingDraft}
                disabled={mappingBusy || Boolean(reviewError) || !accountingReview.length || accountingReview.some(row=>row.required&&row.issues.length>0)}
                className="mt-3 inline-flex items-center gap-2 rounded-md bg-indigo-700 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {mappingBusy && <Loader2 className="h-4 w-4 animate-spin" />}
                Save these settings for review
              </button>
            )}

            {heldApplications>0 && <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
              <p>{heldApplications} membership application invoice(s) are held for accounting review. Approve the relevant settings, then retry. Other holds are not released by this button.</p>
              {canEdit&&<button type="button" onClick={()=>void retryReviewedApplications()} disabled={mappingBusy} className="mt-2 rounded-lg border border-amber-400 bg-white px-3 py-2 font-semibold disabled:opacity-50">Retry reviewed membership invoices</button>}
            </div>}

            {mappingVersions.length > 0 && (
              <div className="mt-4 space-y-2">
                {mappingVersions.map(version => (
                  <div key={version.id} className="rounded-lg border border-gray-200 bg-white p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-semibold text-gray-900">Mapping version {version.version}</p>
                      <span className={`rounded-full px-2 py-1 font-semibold ${
                        version.status === 'approved'
                          ? 'bg-green-100 text-green-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}>
                        {version.status}
                      </span>
                    </div>
                    <details className="mt-2"><summary className="cursor-pointer font-medium text-indigo-700">View saved settings and approval history</summary>
                      <p className="mt-2 text-gray-600">{version.approval_note||'No approval recorded'}</p>
                      <ul className="mt-2 space-y-2">{version.xero_mapping_entries?.map((entry,index)=><li key={index} className="break-words border-t pt-2">{entry.xero_name||entry.purpose}: account {entry.xero_code||'—'} · GST {entry.tax_type||'—'} · item {entry.metadata?.config?.itemCode||'None'}<span className="block text-gray-500">{entry.metadata?.source||'Legacy review — not verified against actual settings'}</span></li>)}</ul>
                    </details>
                    <p className="mt-1 text-gray-600">
                      {version.xero_mapping_entries?.length || 0} saved transaction types
                      {version.effective_from ? ` · effective ${new Date(version.effective_from).toLocaleDateString()}` : ''}
                    </p>
                  </div>
                ))}
              </div>
            )}

            {latestDraftMapping && canEdit && (
              <div className="mt-4 rounded-lg border-2 border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                <p className="font-semibold">Approve version {latestDraftMapping.version}</p>
                <p className="mt-1">
                  Review the saved settings above with your bookkeeper or authorised administrator.
                  Approval locks this snapshot. The server checks that the saved settings still match before accepting approval.
                  After approval, retry held transactions from their review queue; they are not released automatically.
                </p>
                <label className="mt-3 block font-semibold">
                  Written approval record
                  <textarea
                    value={mappingApprovalNote}
                    onChange={event => setMappingApprovalNote(event.target.value)}
                    rows={2}
                    placeholder="Name, date and approval reference"
                    className="mt-1 w-full rounded-md border border-amber-300 bg-white px-3 py-2 font-normal text-gray-950"
                  />
                </label>
                <label className="mt-3 block font-semibold">
                  Type APPROVE XERO MAPPING {latestDraftMapping.version}
                  <input
                    value={mappingConfirmation}
                    onChange={event => setMappingConfirmation(event.target.value)}
                    className="mt-1 w-full rounded-md border border-amber-300 bg-white px-3 py-2 font-normal text-gray-950"
                  />
                </label>
                <button
                  type="button"
                  onClick={approveMapping}
                  disabled={
                    mappingBusy ||
                    mappingApprovalNote.trim().length < 10 ||
                    mappingConfirmation.toUpperCase() !== `APPROVE XERO MAPPING ${latestDraftMapping.version}`
                  }
                  className="mt-3 rounded-md bg-amber-700 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Approve and lock this version
                </button>
              </div>
            )}
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 pt-4">
          <p className="text-xs text-gray-500">
            {connected ? 'Xero is linked. Sending invoices and payments still depends on the separate billing and posting controls.' : 'Connect Xero opens Xero’s own sign-in page. Choose the club organisation and return here to confirm it.'}
          </p>
          <button
            type="button"
            onClick={loadXeroStatus}
            disabled={xeroLoading}
            className="inline-flex items-center gap-2 rounded-md border border-gray-200 bg-white px-3 py-2 text-xs font-medium text-gray-600 hover:bg-gray-50 disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${xeroLoading ? 'animate-spin' : ''}`} />
            Refresh status
          </button>
        </div>
      </div>

      {showAccountTools && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4">
          <div className="w-full max-w-3xl rounded-2xl bg-white shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-gray-200 px-6 py-5">
              <div>
                <h4 className="text-lg font-semibold text-gray-900">Xero account setup tools</h4>
                <p className="mt-1 text-sm text-gray-600">
                  Create the clearing, liability and Stripe fee accounts the CRM expects, then the account selectors below will be ready to use.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAccountTools(false)}
                className="rounded-md p-2 text-gray-500 transition hover:bg-gray-100 hover:text-gray-700"
                aria-label="Close account setup tools"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid gap-3 px-6 py-5 md:grid-cols-2">
              <button
                type="button"
                onClick={createStripeClearingAccount}
                disabled={!connected || !canEdit || creatingStripeAccount}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm font-medium text-blue-700 hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {creatingStripeAccount ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                Make Stripe clearing account
              </button>
              <button
                type="button"
                onClick={createPrepaidClearingAccount}
                disabled={!connected || !canEdit || creatingPrepaidAccount}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-700 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {creatingPrepaidAccount ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                Make Prepaid payment clearing account
              </button>
              <button
                type="button"
                onClick={createVoucherLiabilityAccount}
                disabled={!connected || !canEdit || creatingVoucherLiabilityAccount}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-700 hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {creatingVoucherLiabilityAccount ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                Make Gift voucher liability account
              </button>
              <button
                type="button"
                onClick={createPrepaidLiabilityAccount}
                disabled={!connected || !canEdit || creatingPrepaidLiabilityAccount}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 text-sm font-medium text-teal-700 hover:bg-teal-100 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {creatingPrepaidLiabilityAccount ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                Make Member prepaid liability account
              </button>
              <button
                type="button"
                onClick={createStripeFeeExpenseAccount}
                disabled={!connected || !canEdit || creatingStripeFeeAccount}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-violet-200 bg-violet-50 px-4 py-3 text-sm font-medium text-violet-700 hover:bg-violet-100 disabled:cursor-not-allowed disabled:opacity-60 md:col-span-2"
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
    </section>
  );
};
