import Stripe from "npm:stripe@23.4.0";

export const directStripeEvents = [
  "checkout.session.completed",
  "checkout.session.expired",
  "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed",
  "payment_intent.succeeded",
  "payment_intent.payment_failed",
  "refund.created",
  "refund.updated",
  "refund.failed",
  "charge.dispute.created",
  "charge.dispute.updated",
  "charge.dispute.closed",
  "charge.dispute.funds_withdrawn",
  "charge.dispute.funds_reinstated",
];

// The club key and endpoint secret are a pair. Never fall back to the platform's credentials.
export const directKey = () =>
  Deno.env.get("STRIPE_LIVE_DIRECT_KEY")?.trim() || "";
export const directSigningSecret = () =>
  Deno.env.get("STRIPE_LIVE_DIRECT_WEBHOOK_SECRET")?.trim() || "";
export const directConfigured = () =>
  Boolean(directKey() || directSigningSecret());
export const validDirectKey = () => /^rk_live_[A-Za-z0-9]+$/.test(directKey());
export const validDirectSigningSecret = () =>
  /^whsec_[A-Za-z0-9]+$/.test(directSigningSecret());

export const directClient = () => {
  if (!validDirectKey()) {
    throw new Error("Add the restricted live Stripe key in Supabase.");
  }
  return new Stripe(directKey(), {
    apiVersion: "2026-12-16.endive",
    httpClient: Stripe.createFetchHttpClient(),
    timeout: 9000,
    maxNetworkRetries: 1,
  });
};

export async function checkDirectAccount(
  client = directClient(),
  requireReady = true,
) {
  const account = await client.accounts.retrieveCurrent().catch(() => null);
  if (!account?.id || !/^acct_[a-zA-Z0-9]+$/.test(account.id)) {
    throw new Error(
      "Stripe could not verify the account. Check the restricted key and account read access.",
    );
  }
  if (
    requireReady &&
    (account.country !== "AU" || account.default_currency !== "aud" ||
      !account.charges_enabled ||
      !account.payouts_enabled ||
      account.capabilities?.card_payments !== "active")
  ) {
    throw new Error(
      "Select an Australian Stripe account ready for AUD card payments and payouts.",
    );
  }
  return {
    id: account.id,
    name: account.business_profile?.name ||
      account.settings?.dashboard?.display_name || account.email || account.id,
  };
}

export async function inspectDirectStripe(
  supabaseUrl: string,
  client = directClient(),
) {
  if (!validDirectSigningSecret()) {
    throw new Error("Add the live webhook signing secret in Supabase.");
  }
  const account = await checkDirectAccount(client);
  const target = supabaseUrl.replace(/\/$/, "") +
    "/functions/v1/trial-voucher-stripe-webhook";
  const endpoints = await client.webhookEndpoints.list({ limit: 100 }).catch(
    () => null,
  );
  if (!endpoints) {
    throw new Error(
      "Give the restricted Stripe key read access to webhook endpoints.",
    );
  }
  const matching = endpoints.data.filter((endpoint) =>
    endpoint.livemode && endpoint.status === "enabled" &&
    !endpoint.application && endpoint.url === target
  );
  if (matching.length !== 1) {
    throw new Error(
      "Set up one enabled live webhook for this account at the portal URL.",
    );
  }
  const events = matching[0].enabled_events;
  if (
    !events.includes("*") &&
    directStripeEvents.some((event) => !events.includes(event))
  ) {
    throw new Error(
      "The Stripe webhook is missing events. Check the list in the setup instructions.",
    );
  }
  if (!await client.events.list({ limit: 1 }).catch(() => null)) {
    throw new Error(
      "Give the restricted Stripe key read access to events for payment verification.",
    );
  }
  return account;
}

// Own-account events have no Connect account field. After signature validation,
// retrieve the event with the bound club key and use only Stripe's returned object.
export async function verifiedDirectEvent(
  event: any,
  accountId: string,
  client = directClient(),
) {
  if (
    event?.account != null || event?.context || event?.livemode !== true ||
    !/^evt_[a-zA-Z0-9]+$/.test(event?.id) ||
    !event?.data?.object?.id
  ) throw new Error("Expected an own-account live Stripe event.");
  const confirmed = await client.events.retrieve(event.id).catch(() => null);
  if (
    !confirmed || confirmed.id !== event.id || confirmed.account != null ||
    confirmed.context ||
    !confirmed.livemode || confirmed.type !== event.type ||
    (confirmed.data.object as any)?.id !== event.data.object.id
  ) {
    throw new Error("Stripe could not confirm this event on the club account.");
  }
  return { ...confirmed, account: accountId };
}

// A club account can also serve other sites. Only portal-tagged sessions are ours.
export function portalCheckout(object: any) {
  const metadata = object?.metadata;
  return Boolean(
    metadata?.voucher_id || metadata?.renewal_order ||
      metadata?.flight_log_id ||
      [
        "flight_log",
        "xero_invoice_payment",
        "member_topup",
        "member_card_setup",
        "membership_payment_setup",
      ].includes(metadata?.crm_payment_type),
  );
}

export function matchesDirectVoucher(voucher: any, session: any) {
  return Boolean(
    voucher && voucher.stripe_mode === "live" && !voucher.is_test_mode &&
      session?.livemode === true && session.mode === "payment" &&
      voucher.payment_source === "stripe" &&
      voucher.id === session.metadata?.voucher_id &&
      voucher.id === session.client_reference_id &&
      voucher.product_id === session.metadata?.product_id &&
      voucher.stripe_checkout_session_id &&
      voucher.stripe_checkout_session_id === session.id &&
      session.currency === "aud" && session.amount_total > 0 &&
      session.amount_total === Math.round(Number(voucher.payment_amount) * 100),
  );
}

export function validVoucherCheckout(
  session: any,
  voucherId: string,
  productId: string,
  amount: number,
) {
  return Boolean(
    session?.id && session.status === "open" &&
      session.url?.startsWith("https://") &&
      matchesDirectVoucher({
        id: voucherId,
        product_id: productId,
        payment_amount: amount,
        stripe_mode: "live",
        payment_source: "stripe",
        stripe_checkout_session_id: session.id,
      }, session),
  );
}

export function voucherPriceFields(
  product: any,
  priceId: string,
  direct: boolean,
) {
  if (!direct) return priceId ? { "line_items[0][price]": priceId } : null;
  const cents = Math.round(Number(product.price) * 100);
  if (
    !product.is_active || !Number.isSafeInteger(cents) || cents <= 0 ||
    cents > 99999999 ||
    !product.name?.trim() || !(Number(product.duration_minutes) > 0)
  ) return null;
  return {
    "line_items[0][price_data][currency]": "aud",
    "line_items[0][price_data][product_data][name]": product.name.trim() +
      " · " + product.duration_minutes + " min",
    "line_items[0][price_data][unit_amount]": String(cents),
  };
}
