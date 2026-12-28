import { hasSharedFlightBillingScope } from './sharedFlightBilling.ts';

export type FinancialProviderMode =
  | "disabled"
  | "stripe_only"
  | "xero_only"
  | "combined";

export type ProviderAvailability = {
  linked: boolean;
  configured: boolean;
  connected: boolean;
  status: "connected" | "disconnected" | "configuration_required";
  reason: string | null;
};

export type FinancialProviderCapabilities = {
  mode: FinancialProviderMode;
  financeEnabled: boolean;
  billingActionsEnabled: boolean;
  stripe: ProviderAvailability & {
    paymentsAvailable: boolean;
    voucherCheckoutAvailable: boolean;
    direct?: boolean;
    mode: "test" | "live";
  };
  xero: ProviderAvailability & {
    accountingAvailable: boolean;
    postingAvailable: boolean;
    manualSharedFlightBillingAvailable: boolean;
    voucherSyncAvailable: boolean;
    connectionMode: "disconnected" | "inventory_only" | "draft_only" | "posting";
  };
  combined: {
    paymentReconciliationAvailable: boolean;
  };
};

type CapabilityEvidence = {
  billingActionsEnabled?: boolean;
  stripeAccountId?: unknown;
  stripeConfigured?: boolean;
  directStripe?: boolean;
  cardPaymentsEnabled?: boolean;
  voucherCheckoutEnabled?: boolean | null;
  stripeMode?: "test" | "live";
  xeroTenantId?: unknown;
  xeroExpectedTenantId?: unknown;
  xeroHasRefreshToken?: boolean;
  xeroDisconnected?: boolean;
  xeroConfigured?: boolean;
  xeroPostingEnabled?: boolean;
  xeroScope?: unknown;
  xeroVoucherSyncEnabled?: boolean;
  xeroConnectionMode?: "disconnected" | "inventory_only" | "draft_only" | "posting";
};

const clean = (value: unknown) => String(value || "").trim();

export const deriveFinancialProviderCapabilities = (
  evidence: CapabilityEvidence,
): FinancialProviderCapabilities => {
  const actionsEnabled=evidence.billingActionsEnabled===true;
  const stripeLinked = /^acct_[A-Za-z0-9_]+$/.test(
    clean(evidence.stripeAccountId),
  );
  const stripeConfigured = evidence.stripeConfigured === true;
  const stripeConnected = stripeLinked && stripeConfigured;
  const stripeStatus = stripeConnected
    ? "connected"
    : stripeLinked
    ? "configuration_required"
    : "disconnected";

  const xeroTenantId = clean(evidence.xeroTenantId);
  const xeroExpectedTenantId = clean(evidence.xeroExpectedTenantId);
  const xeroTenantMatches = Boolean(
    xeroTenantId &&
      xeroExpectedTenantId &&
      xeroTenantId === xeroExpectedTenantId,
  );
  const xeroLinked = Boolean(
    xeroTenantMatches &&
      evidence.xeroHasRefreshToken &&
      !evidence.xeroDisconnected,
  );
  const xeroConfigured = evidence.xeroConfigured === true;
  const xeroConnected = xeroLinked && xeroConfigured;
  const xeroStatus = xeroConnected
    ? "connected"
    : xeroLinked
    ? "configuration_required"
    : "disconnected";
  const xeroConnectionMode = evidence.xeroConnectionMode || "disconnected";
  const xeroPostingAvailable = Boolean(
    xeroConnected &&
      actionsEnabled && evidence.xeroPostingEnabled &&
      (xeroConnectionMode === "draft_only" ||
        xeroConnectionMode === "posting"),
  );

  const financeEnabled = stripeConnected || xeroConnected;
  const mode: FinancialProviderMode = stripeConnected && xeroConnected
    ? "combined"
    : stripeConnected
    ? "stripe_only"
    : xeroConnected
    ? "xero_only"
    : "disabled";

  return {
    mode,
    financeEnabled,
    billingActionsEnabled: actionsEnabled,
    stripe: {
      linked: stripeLinked,
      ...(evidence.directStripe && { direct: true }),
      configured: stripeConfigured,
      connected: stripeConnected,
      status: stripeStatus,
      reason: stripeConnected
        ? null
        : stripeLinked
        ? "Stripe is linked, but the active Stripe credentials are not configured."
        : "Stripe is not connected.",
      paymentsAvailable: stripeConnected && actionsEnabled && (!evidence.directStripe || evidence.cardPaymentsEnabled === true),
      voucherCheckoutAvailable: stripeConnected && (evidence.voucherCheckoutEnabled ?? actionsEnabled),
      mode: evidence.stripeMode === "live" ? "live" : "test",
    },
    xero: {
      linked: xeroLinked,
      configured: xeroConfigured,
      connected: xeroConnected,
      status: xeroStatus,
      reason: xeroConnected
        ? null
        : xeroTenantId && xeroExpectedTenantId &&
            xeroTenantId !== xeroExpectedTenantId
        ? "Xero is linked to a different organisation than the pinned organisation."
        : xeroLinked
        ? "Xero is linked, but its credentials or encryption key are not configured."
        : "Xero is not connected.",
      accountingAvailable: xeroConnected,
      postingAvailable: xeroPostingAvailable,
      manualSharedFlightBillingAvailable: xeroConnected &&
        ['inventory_only', 'draft_only', 'posting'].includes(xeroConnectionMode) && hasSharedFlightBillingScope(evidence.xeroScope),
      voucherSyncAvailable: Boolean(
        xeroConnected && evidence.xeroPostingEnabled && evidence.xeroVoucherSyncEnabled && xeroConnectionMode === "posting"
      ),
      connectionMode: xeroConnectionMode,
    },
    combined: {
      paymentReconciliationAvailable: Boolean(
        stripeConnected && xeroPostingAvailable,
      ),
    },
  };
};
