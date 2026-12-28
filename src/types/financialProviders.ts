export type FinancialProviderMode = 'disabled' | 'stripe_only' | 'xero_only' | 'combined';

export interface ProviderAvailability {
  linked: boolean;
  configured: boolean;
  connected: boolean;
  status: 'connected' | 'disconnected' | 'configuration_required';
  reason: string | null;
}

export interface FinancialProviderCapabilities {
  mode: FinancialProviderMode;
  financeEnabled: boolean;
  billingActionsEnabled?: boolean;
  flightInvoicingEnabled?: boolean;
  flightInvoicePolicy?: {
    postingEnabled: boolean;
    creditEnabled: boolean;
    deliveryEnabled: boolean;
    statusSyncEnabled: boolean;
    dueDays: number;
    xeroPostingEnabled: boolean;
    stripeDeliveryConfigured: boolean;
  };
  flightPrepaidAllocationEnabled?: boolean;
  stripe: ProviderAvailability & {
    paymentsAvailable: boolean;
    voucherCheckoutAvailable?: boolean;
    direct?: boolean;
    mode: 'test' | 'live';
  };
  xero: ProviderAvailability & {
    accountingAvailable: boolean;
    postingAvailable: boolean;
    manualSharedFlightBillingAvailable?: boolean;
    voucherSyncAvailable?: boolean;
    connectionMode: 'disconnected' | 'inventory_only' | 'draft_only' | 'posting';
  };
  combined: {
    paymentReconciliationAvailable: boolean;
  };
}

export const disabledFinancialProviderCapabilities: FinancialProviderCapabilities = {
  mode: 'disabled',
  financeEnabled: false,
  billingActionsEnabled: false,
  stripe: {
    linked: false,
    configured: false,
    connected: false,
    status: 'disconnected',
    reason: 'Stripe is not connected.',
    paymentsAvailable: false,
    voucherCheckoutAvailable: false,
    mode: 'test',
  },
  xero: {
    linked: false,
    configured: false,
    connected: false,
    status: 'disconnected',
    reason: 'Xero is not connected.',
    accountingAvailable: false,
    postingAvailable: false,
    connectionMode: 'disconnected',
  },
  combined: {
    paymentReconciliationAvailable: false,
  },
};
