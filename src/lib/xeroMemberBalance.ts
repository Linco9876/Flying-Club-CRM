import { confirmedMoney } from '../utils/balancePresentation';
import { showInvoicePdfLoading } from './invoicePdfLoading';
import { cachedXeroRead, clearXeroReadCache } from './xeroReadCache';
import { publicSupabaseKey, publicSupabaseUrl, supabase } from './supabase';
import { getSupabaseFunctionErrorMessage } from './supabaseFunctionErrors';

export interface XeroMemberBalance {
  connected: boolean;
  checkedAt?: string;
  userId?: string;
  name?: string;
  email?: string;
  xeroContactId?: string | null;
  linked?: boolean;
  availableCredit?: number;
  creditNoteCredit?: number;
  totalCredit?: number;
  overpaymentCredit?: number;
  prepaymentCredit?: number;
  outstandingInvoiceTotal?: number;
  netBalance?: number;
  minimumPrepaidPack?: number;
  eligibleForPrepaid?: boolean;
}

export interface XeroMemberBalanceListResponse {
  connected: boolean;
  minimumPrepaidPack?: number;
  balances?: Array<XeroMemberBalance>;
}

export interface XeroPortalInvoice {
  invoiceId: string;
  invoiceNumber: string;
  reference: string;
  status: string;
  date: string;
  dueDate: string;
  currency: string;
  total: number;
  amountPaid: number;
  amountCredited: number;
  amountDue: number;
  url: string;
  flightCorrection?: { total: number; adjustment: number; soloRate?: number; dualRate?: number };
}

export interface XeroCreditHistoryEntry {
  id: string;
  kind: 'overpayment' | 'prepayment' | 'credit_note';
  date: string;
  total: number;
  remaining: number;
  currency: string;
  allocations: { id: string; date: string; amount: number; invoiceNumber: string }[];
}

export interface XeroPortalInvoicesResponse extends XeroMemberBalance {
  creditHistory?: XeroCreditHistoryEntry[];
  invoices: XeroPortalInvoice[];
}

export interface XeroInvoicePaymentResponse {
  paidWithCredit?: boolean;
  paidWithSavedCard?: boolean;
  creditApplied?: number;
  amountToPay?: number;
  stripePaymentIntentId?: string;
  xeroPaymentId?: string;
  allocations?: Array<Record<string, unknown>>;
  checkoutUrl?: string;
  sessionId?: string;
  paymentRecordId?: string;
  invoice?: XeroPortalInvoice;
}

export const XERO_MEMBER_BALANCE_UPDATED_EVENT = 'xero-member-balance-updated';

export const publishXeroMemberBalance = (balance: XeroMemberBalance | null) => {
  window.dispatchEvent(new CustomEvent<XeroMemberBalance | null>(XERO_MEMBER_BALANCE_UPDATED_EVENT, {
    detail: balance,
  }));
};

const clearOwnXeroReadCache = clearXeroReadCache;
export const fetchUserXeroInvoices = async (userId: string, options: { forceRefresh?: boolean } = {}) => {
  return cachedXeroRead<XeroPortalInvoicesResponse>(`member:${userId}`, async () => {
    const { data, error } = await supabase.functions.invoke<XeroPortalInvoicesResponse>('member-xero-balance', {body:{action:'invoices',userId,forceRefresh:options.forceRefresh===true}});
    if(error)throw new Error(await getSupabaseFunctionErrorMessage(error,'Failed to load Xero invoices and credits'));
    if ((data as any)?.error) throw new Error((data as any).error);
    if (!data || typeof data.connected !== 'boolean' || (data.connected && typeof data.linked !== 'boolean') || (data.userId && data.userId !== userId)) throw new Error('Xero returned incomplete account information. Please refresh.');
    if (data?.connected && data.linked) {
      if (confirmedMoney(data.availableCredit) === null || confirmedMoney(data.outstandingInvoiceTotal) === null || confirmedMoney(data.netBalance) === null) {
        throw new Error('Xero returned incomplete balance information. Please refresh or contact the club.');
      }
    }
    return data;
  },options.forceRefresh===true);
};
export const fetchUserXeroBalance = (userId: string, options: { forceRefresh?: boolean } = {}) => {
  const action = options.forceRefresh ? 'refresh-balance' : 'saved-balance';
  return cachedXeroRead<XeroMemberBalance>(action + ':' + userId, async () => {
    const { data, error } = await supabase.functions.invoke<XeroMemberBalance>('member-xero-balance', { body: { action, userId } });
    if (error) throw new Error(await getSupabaseFunctionErrorMessage(error, 'Could not load prepaid credit.'));
    if (!data || (data.connected && data.userId !== userId)) throw new Error('Could not confirm the Xero account.');
    if (data.linked && data.availableCredit != null && (!data.checkedAt || confirmedMoney(data.availableCredit) === null ||
      confirmedMoney(data.netBalance) === null || confirmedMoney(data.outstandingInvoiceTotal) === null)) {
      throw new Error('Incomplete Xero balance.');
    }
    if (options.forceRefresh) {
      if (!data.linked || confirmedMoney(data.availableCredit) === null) throw new Error('Could not verify the latest balance.');
      clearXeroReadCache();
      publishXeroMemberBalance(data);
    }
    return data;
  }, options.forceRefresh === true, 10_000);
};
export const fetchOwnXeroInvoices = async (options: {forceRefresh?:boolean;priorityRefresh?:boolean} = {}) => {
  const {data}=await supabase.auth.getSession();
  if(!data.session?.user.id)throw new Error('Sign in to view Xero information.');
  return fetchUserXeroInvoices(data.session.user.id, options);
};
export const fetchOwnXeroBalance = async () => {
  const { data } = await supabase.auth.getSession();
  if (!data.session?.user.id) throw new Error('Sign in to view Xero information.');
  return fetchUserXeroBalance(data.session.user.id);
};

export const payOwnXeroInvoice = async ({
  invoiceId,
  useCredit = true,
  paymentMode = 'checkout',
  successUrl,
  cancelUrl,
}: {
  invoiceId: string;
  useCredit?: boolean;
  paymentMode?: 'checkout' | 'saved_card' | 'credit_only';
  successUrl?: string;
  cancelUrl?: string;
}) => {
  clearOwnXeroReadCache();
  const { data, error } = await supabase.functions.invoke<XeroInvoicePaymentResponse>('member-xero-balance', {
    body: {
      action: 'pay-invoice',
      invoiceId,
      useCredit,
      paymentMode,
      successUrl,
      cancelUrl,
    },
  });

  if (error) {
    throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to prepare invoice payment'));
  }

  clearOwnXeroReadCache();
  return data ?? {};
};

export const openXeroInvoicePdf = async (invoiceId: string, userId?: string, showDiagnostics = false) => {
  // Reserve the tab during the click so async authentication/fetch does not trigger popup blocking.
  const tab = window.open('about:blank', '_blank');
  if (!tab) throw new Error('Allow pop-ups for the portal to open invoice PDFs.');
  tab.opener = null;
  const { showError, showReady } = showInvoicePdfLoading(tab);
  try {
  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (!accessToken) {
    throw new Error('You need to be logged in to view this invoice');
  }

  const response = await fetch(`${publicSupabaseUrl}/functions/v1/member-xero-balance`, {
    method: 'POST',
    headers: {
      apikey: publicSupabaseKey,
      authorization: `Bearer ${accessToken}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      action: 'invoice-pdf',
      invoiceId,
      userId,
    }),
  });

  if (!response.ok) {
    const text = await response.text();
    let message = 'Failed to load invoice';
    try {
      const payload = JSON.parse(text);
      message = payload?.error || message;
    } catch {
      if (text) message = text;
    }
    throw new Error(message);
  }

  const blob = await response.blob();
  if (tab.closed) return;
  showReady();
  await new Promise(resolve => setTimeout(resolve, 900));
  if (tab.closed) return;
  const url = URL.createObjectURL(blob);
  if (!tab.closed) tab.location.replace(url);
  setTimeout(() => URL.revokeObjectURL(url), 300_000);
  } catch (error) {
    const message = showDiagnostics && error instanceof Error
      ? error.message
      : 'Could not open the invoice. Please try again.';
    if (!tab.closed) showError(message);
    throw new Error(message, { cause: error });
  }
};

export const openOwnXeroInvoicePdf = (invoiceId: string, _invoiceNumber?: string | null, showDiagnostics = false) =>
  openXeroInvoicePdf(invoiceId, undefined, showDiagnostics);

export const fetchAllMemberXeroBalances = async () => {
  const { data, error } = await supabase.functions.invoke<XeroMemberBalanceListResponse>('member-xero-balance', {
    body: { action: 'all' },
  });

  if (error) {
    throw new Error(await getSupabaseFunctionErrorMessage(error, 'Failed to load member Xero balances'));
  }

  if ((data as any)?.error) throw new Error((data as any).error);
  return data ?? { connected: false, balances: [] };
};
