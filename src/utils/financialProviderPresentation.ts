import type { FinancialProviderCapabilities } from '../types/financialProviders';

export const financialProviderModeLabel = (
  capabilities: FinancialProviderCapabilities,
) => {
  switch (capabilities.mode) {
    case 'combined':
      return 'Stripe and Xero connected';
    case 'stripe_only':
      return 'Stripe connected';
    case 'xero_only':
      return 'Xero connected';
    default:
      return 'Financial services disconnected';
  }
};

export const financialProviderModeDescription = (
  capabilities: FinancialProviderCapabilities,
) => {
  if (capabilities.flightInvoicingEnabled && capabilities.billingActionsEnabled !== true) return 'Flight invoicing is enabled. Staff can apply verified credit. Card payments and automatic billing are off.';
  if (capabilities.billingActionsEnabled !== true) return 'You can view invoices and credit. Billing and payments are paused.';
  switch (capabilities.mode) {
    case 'combined':
      return capabilities.combined.paymentReconciliationAvailable
        ? 'Online payments, Xero accounting, and payment reconciliation are available.'
        : 'Online payments and Xero accounting are available. Xero posting remains in its controlled review mode.';
    case 'stripe_only':
      return 'Online payments remain available. Xero balances, invoices, prepaid credit, and accounting sync are hidden.';
    case 'xero_only':
      return 'Xero balances, invoices, and accounting remain available. Card, BECS, and payment-link actions are hidden.';
    default:
      return 'Connect Stripe or Xero in Settings → Integrations to enable financial features.';
  }
};

export const shouldCaptureFinancialDetails = (
  capabilities: FinancialProviderCapabilities,
) => Boolean(
  capabilities.billingActionsEnabled === true && capabilities.financeEnabled &&
    (capabilities.stripe.connected || capabilities.xero.connected),
);

export const shouldCaptureFlightFinancialDetails = (capabilities: FinancialProviderCapabilities) =>
  shouldCaptureFinancialDetails(capabilities) || capabilities.flightInvoicingEnabled === true;
