import {
  assertEquals,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import { deriveFinancialProviderCapabilities } from "./financialCapabilities.ts";

Deno.test("neither provider disables finance", () => {
  const result = deriveFinancialProviderCapabilities({});
  assertEquals(result.mode, "disabled");
  assertEquals(result.financeEnabled, false);
  assertEquals(result.stripe.connected, false);
  assertEquals(result.xero.connected, false);
});

Deno.test("Stripe can operate without Xero", () => {
  const result = deriveFinancialProviderCapabilities({
    billingActionsEnabled: true,
    stripeAccountId: "acct_test123",
    stripeConfigured: true,
    stripeMode: "test",
  });
  assertEquals(result.mode, "stripe_only");
  assertEquals(result.stripe.paymentsAvailable, true);
  assertEquals(result.xero.accountingAvailable, false);
  assertEquals(result.combined.paymentReconciliationAvailable, false);
});

Deno.test("Xero can operate without Stripe", () => {
  const result = deriveFinancialProviderCapabilities({
    billingActionsEnabled: true,
    xeroTenantId: "tenant-1",
    xeroExpectedTenantId: "tenant-1",
    xeroHasRefreshToken: true,
    xeroConfigured: true,
    xeroPostingEnabled: true,
    xeroConnectionMode: "draft_only",
  });
  assertEquals(result.mode, "xero_only");
  assertEquals(result.stripe.paymentsAvailable, false);
  assertEquals(result.xero.accountingAvailable, true);
  assertEquals(result.xero.postingAvailable, true);
});

Deno.test("both providers enable combined reconciliation", () => {
  const result = deriveFinancialProviderCapabilities({
    billingActionsEnabled: true,
    stripeAccountId: "acct_test123",
    stripeConfigured: true,
    stripeMode: "test",
    xeroTenantId: "tenant-1",
    xeroExpectedTenantId: "tenant-1",
    xeroHasRefreshToken: true,
    xeroConfigured: true,
    xeroPostingEnabled: true,
    xeroConnectionMode: "posting",
  });
  assertEquals(result.mode, "combined");
  assertEquals(result.combined.paymentReconciliationAvailable, true);
});

Deno.test("stale links are not reported as connected", () => {
  const stripe = deriveFinancialProviderCapabilities({
    billingActionsEnabled: true,
    stripeAccountId: "acct_test123",
    stripeConfigured: false,
  });
  assertEquals(stripe.stripe.linked, true);
  assertEquals(stripe.stripe.connected, false);
  assertEquals(stripe.stripe.status, "configuration_required");

  const xero = deriveFinancialProviderCapabilities({
    billingActionsEnabled: true,
    xeroTenantId: "tenant-1",
    xeroExpectedTenantId: "tenant-1",
    xeroHasRefreshToken: true,
    xeroConfigured: false,
    xeroConnectionMode: "posting",
  });
  assertEquals(xero.xero.linked, true);
  assertEquals(xero.xero.connected, false);
  assertEquals(xero.xero.postingAvailable, false);
});

Deno.test("disconnected Xero is unavailable even when a tenant remains stored", () => {
  const result = deriveFinancialProviderCapabilities({
    billingActionsEnabled: true,
    xeroTenantId: "tenant-1",
    xeroExpectedTenantId: "tenant-1",
    xeroHasRefreshToken: true,
    xeroDisconnected: true,
    xeroConfigured: true,
    xeroPostingEnabled: true,
    xeroConnectionMode: "posting",
  });
  assertEquals(result.mode, "disabled");
  assertEquals(result.xero.linked, false);
  assertEquals(result.xero.connected, false);
});

Deno.test("a mismatched pinned Xero tenant is never available", () => {
  const result = deriveFinancialProviderCapabilities({
    billingActionsEnabled: true,
    xeroTenantId: "wrong-tenant",
    xeroExpectedTenantId: "bfc-tenant",
    xeroHasRefreshToken: true,
    xeroConfigured: true,
    xeroPostingEnabled: true,
    xeroConnectionMode: "posting",
  });
  assertEquals(result.mode, "disabled");
  assertEquals(result.xero.connected, false);
  assertEquals(
    result.xero.reason,
    "Xero is linked to a different organisation than the pinned organisation.",
  );
});

Deno.test("connecting providers without opt-in only enables reads", () => {
 const result=deriveFinancialProviderCapabilities({stripeAccountId:'acct_test',stripeConfigured:true,xeroTenantId:'tenant-1',xeroExpectedTenantId:'tenant-1',xeroHasRefreshToken:true,xeroConfigured:true,xeroPostingEnabled:true,xeroConnectionMode:'posting'});
 assertEquals(result.billingActionsEnabled,false);
 assertEquals(result.xero.accountingAvailable,true);
 assertEquals(result.xero.postingAvailable,false);
 assertEquals(result.stripe.paymentsAvailable,false);
 assertEquals(result.combined.paymentReconciliationAvailable,false);
});

Deno.test("scoped voucher sales leave other payment features disabled", () => {
  const evidence = { stripeAccountId: "acct_test123", stripeConfigured: true };
  const enabled = deriveFinancialProviderCapabilities({ ...evidence, voucherCheckoutEnabled: true });
  assertEquals(enabled.stripe.voucherCheckoutAvailable, true);
  assertEquals(enabled.stripe.paymentsAvailable, false);
  const paused = deriveFinancialProviderCapabilities({
    ...evidence,
    billingActionsEnabled: true,
    voucherCheckoutEnabled: false,
  });
  assertEquals(paused.stripe.voucherCheckoutAvailable, false);
  assertEquals(paused.stripe.paymentsAvailable, true);
  assertEquals(deriveFinancialProviderCapabilities({
    voucherCheckoutEnabled: true,
  }).stripe.voucherCheckoutAvailable, false);
});

Deno.test("voucher queue recovery works without general Xero posting", () => {
  const evidence = {
    xeroTenantId: "BFC", xeroExpectedTenantId: "BFC", xeroConfigured: true,
    xeroHasRefreshToken: true, xeroPostingEnabled: true,
    xeroConnectionMode: "posting" as const, xeroVoucherSyncEnabled: true,
  };
  const scoped = deriveFinancialProviderCapabilities(evidence);
  assertEquals(scoped.xero.voucherSyncAvailable, true);
  assertEquals(scoped.xero.postingAvailable, false);
  assertEquals(deriveFinancialProviderCapabilities({
    ...evidence, xeroExpectedTenantId: "other",
  }).xero.voucherSyncAvailable, false);
});

Deno.test("manual shared flight billing uses verified invoice and payment scopes independently", () => {
  const evidence = {
    billingActionsEnabled: false,
    xeroTenantId: "club",
    xeroExpectedTenantId: "club",
    xeroHasRefreshToken: true,
    xeroConfigured: true,
    xeroPostingEnabled: false,
    xeroConnectionMode: "inventory_only" as const,
    xeroScope: "accounting.invoices accounting.payments",
  };
  const state = deriveFinancialProviderCapabilities(evidence);
  assertEquals(state.xero.manualSharedFlightBillingAvailable, true);
  assertEquals(state.xero.postingAvailable, false);
  assertEquals(state.billingActionsEnabled, false);
  assertEquals(deriveFinancialProviderCapabilities({ ...evidence, xeroConnectionMode: 'draft_only' }).xero.manualSharedFlightBillingAvailable, true);
  assertEquals(deriveFinancialProviderCapabilities({ ...evidence, xeroExpectedTenantId: "other" }).xero.manualSharedFlightBillingAvailable, false);
  assertEquals(deriveFinancialProviderCapabilities({ ...evidence, xeroScope: "accounting.invoices.read" }).xero.manualSharedFlightBillingAvailable, false);
});
