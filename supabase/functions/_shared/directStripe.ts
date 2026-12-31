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

type StripeRead = "account" | "events" | "webhook endpoints";
type LinkedEndpoint = { accountId: string; endpointId: string };

// Stripe errors can include part of the API key. Never forward provider text to the UI.
function readFailure(resource: StripeRead, error: unknown): Error {
  const { statusCode, type } =
    error as { statusCode?: number; type?: string } ?? {};
  console.warn(
    "Stripe verification failed",
    resource,
    Number.isInteger(statusCode) ? statusCode : "network",
  );
  if (statusCode === 401) {
    return new Error(
      "Stripe rejected the restricted key (401). Check the current live key in Supabase.",
    );
  }
  if (statusCode === 403) {
    return new Error(
      `Stripe denied access to ${resource} (403). Check the restricted key’s read permissions and IP restrictions in Stripe Workbench.`,
    );
  }
  if (statusCode === 429) {
    return new Error(
      "Stripe is rate limiting requests (429). Wait a minute and try again.",
    );
  }
  if (type === "StripeConnectionError" || (statusCode && statusCode >= 500)) {
    return new Error(
      `Stripe is temporarily unavailable while checking ${resource}. Try again shortly.`,
    );
  }
  const code = Number.isInteger(statusCode) ? ` (${statusCode})` : "";
  return new Error(
    `Stripe could not read ${resource}${code}. Check the request in Stripe Workbench.`,
  );
}

function accountPermissionDenied(error: unknown) {
  if (
    !(error instanceof Stripe.errors.StripePermissionError) ||
    error.statusCode !== 403
  ) return false;
  // Only a missing read permission can use the alternate identity check.
  return /limited_account_retrieve|insufficient permissions|(?:do|does) not have (?:the )?(?:required )?permissions?|missing permissions?|permission(?:s)? (?:is |are )?required/i
    .test(error.message) &&
    !/ip address|ip restriction|allowlist|forbidden ip/i.test(error.message);
}

type ClubIdentity = LinkedEndpoint & {
  name: string;
  url: string;
  country: string;
  currency: string;
};

const webhookUrl = (supabaseUrl: string) =>
  supabaseUrl.replace(/\/$/, "") + "/functions/v1/trial-voucher-stripe-webhook";

// Read only the independent server record. Never use the account or endpoint
// supplied by a browser, a Stripe error, or the webhook's mutable metadata.
export async function directStripeIdentity(
  admin: any,
  supabaseUrl: string,
): Promise<ClubIdentity | null> {
  const { data, error } = await admin.rpc("direct_stripe_identity");
  if (error) {
    throw new Error("Could not load the club’s Stripe verification settings.");
  }
  if (data === null) return null;
  if (
    !data || !/^acct_[A-Za-z0-9]+$/.test(data.accountId) ||
    !/^we_[A-Za-z0-9]+$/.test(data.endpointId) ||
    data.url !== webhookUrl(supabaseUrl) || data.country !== "AU" ||
    data.currency !== "aud" ||
    typeof data.name !== "string" || !data.name.trim()
  ) {
    throw new Error(
      "Check the club’s verified Stripe account and webhook settings.",
    );
  }
  return data;
}

// Stripe does not guarantee context on own-account events. An independently
// verified, account-scoped endpoint can establish identity in that case.
// New payment requests still require evidence of payment capability.
async function latestAccountUpdate(client: Stripe, linked?: LinkedEndpoint) {
  const events = await client.events.list({ type: "account.updated", limit: 1 })
    .catch((error) => {
      throw readFailure("events", error);
    });
  const event = events.data?.[0];
  const now = Math.floor(Date.now() / 1000);
  if (
    event?.object !== "event" || event.type !== "account.updated" ||
    !/^evt_[A-Za-z0-9]+$/.test(event.id) ||
    event.account != null || event.livemode !== true ||
    !Number.isSafeInteger(event.created) || event.created > now + 60 ||
    event.created <= now - 30 * 86400 ||
    event.data?.object?.object !== "account" ||
    (linked ? linked.accountId !== event.data.object.id : !event.context) ||
    !ownContext(event.context, event.data.object.id)
  ) {
    throw new Error(
      "Stripe could not confirm current card and payout eligibility. Check account access before accepting payments.",
    );
  }
  return { account: event.data.object, updatedAt: event.created };
}

async function verifyLinkedEndpoint(
  client: Stripe,
  linked: LinkedEndpoint,
  acceptingPayments: boolean,
  expectedUrl?: string,
) {
  const endpoint = await client.webhookEndpoints.retrieve(linked.endpointId)
    .catch((cause) => {
      throw readFailure("webhook endpoints", cause);
    });
  if (
    endpoint.id !== linked.endpointId || endpoint.livemode !== true ||
    endpoint.application != null ||
    (acceptingPayments && endpoint.status !== "enabled") ||
    (expectedUrl && endpoint.url !== expectedUrl)
  ) {
    throw new Error("Stripe could not verify the linked club webhook.");
  }
}

export async function checkDirectAccount(
  client = directClient(),
  requireReady = true,
  linked?: LinkedEndpoint,
) {
  let account: Stripe.Account;
  let updatedAt: number | null = null;
  try {
    account = await client.accounts.retrieveCurrent();
  } catch (error) {
    if (!accountPermissionDenied(error)) throw readFailure("account", error);
    // Existing payments must remain reconcilable even after Stripe's 30-day
    // event history expires. The endpoint ID was bound during MFA confirmation.
    if (linked && /^we_[A-Za-z0-9]+$/.test(linked.endpointId)) {
      await verifyLinkedEndpoint(client, linked, requireReady);
      if (!requireReady) {
        return { id: linked.accountId, name: linked.accountId, updatedAt };
      }
    }
    const bound = linked && /^we_[A-Za-z0-9]+$/.test(linked.endpointId)
      ? linked
      : undefined;
    ({ account, updatedAt } = await latestAccountUpdate(client, bound));
  }
  if (!account?.id || !/^acct_[a-zA-Z0-9]+$/.test(account.id)) {
    throw new Error("Stripe did not return a valid club account ID.");
  }
  if (
    requireReady &&
    (account.country !== "AU" || account.default_currency !== "aud" ||
      account.charges_enabled !== true ||
      account.payouts_enabled !== true ||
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
    updatedAt,
  };
}

export async function inspectDirectStripe(
  supabaseUrl: string,
  client = directClient(),
  identity?: ClubIdentity | null,
) {
  if (!validDirectSigningSecret()) {
    throw new Error("Add the live webhook signing secret in Supabase.");
  }
  const target = webhookUrl(supabaseUrl);
  // A live endpoint is a Stripe-owned, account-scoped resource. Reading the
  // exact ID with the supplied key proves ownership without account read access.
  // Linking does not confer payment permission or enable any payment method.
  if (identity) {
    if (identity.url !== target) {
      throw new Error("Check the club’s Stripe webhook URL.");
    }
    await verifyLinkedEndpoint(client, identity, true, target);
  }
  const account = identity
    ? { id: identity.accountId, name: identity.name, updatedAt: null }
    : await checkDirectAccount(client);
  const endpoints = await client.webhookEndpoints.list({ limit: 100 })
    .catch((error) => {
      throw readFailure("webhook endpoints", error);
    });
  const matching = endpoints.data.filter((endpoint) =>
    endpoint.livemode === true && endpoint.status === "enabled" &&
    endpoint.application == null && endpoint.url === target
  );
  if (
    matching.length !== 1 || !/^we_[A-Za-z0-9]+$/.test(matching[0].id) ||
    endpoints.has_more || (identity && matching[0].id !== identity.endpointId)
  ) {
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
  if (!account.updatedAt) {
    const recent = await client.events.list({ limit: 1 }).catch((error) => {
      throw readFailure("events", error);
    });
    if (!Array.isArray(recent?.data)) {
      throw new Error("Stripe did not return a valid events list.");
    }
  }
  return {
    id: account.id,
    name: account.name,
    endpointId: matching[0].id,
    updatedAt: account.updatedAt,
  };
}

function ownContext(context: unknown, accountId: string) {
  return /^acct_[A-Za-z0-9]+$/.test(accountId) &&
    (context == null || context === accountId);
}

// Own-account events have no Connect account field. After signature validation,
// retrieve the event with the bound club key and use only Stripe's returned object.
export async function verifiedDirectEvent(
  event: any,
  accountId: string,
  client = directClient(),
) {
  if (
    event?.account != null || !ownContext(event?.context, accountId) ||
    event?.livemode !== true ||
    !/^evt_[a-zA-Z0-9]+$/.test(event?.id) ||
    !event?.data?.object?.id
  ) throw new Error("Expected an own-account live Stripe event.");
  const confirmed = await client.events.retrieve(event.id).catch(() => null);
  if (
    !confirmed || confirmed.id !== event.id || confirmed.account != null ||
    !ownContext(confirmed.context, accountId) ||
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

// Shared by the initial session, the return page and the webhook. A valid
// signature by itself is not proof that the right order was paid.
function sameVoucherOrder(voucher: any, session: any) {
  return Boolean(
    voucher?.id && voucher.product_id && session?.mode === "payment" &&
      voucher.id === session.metadata?.voucher_id &&
      voucher.id === session.client_reference_id &&
      voucher.product_id === session.metadata?.product_id &&
      voucher.stripe_checkout_session_id &&
      voucher.stripe_checkout_session_id === session.id &&
      session.currency === "aud" && session.amount_total > 0 &&
      session.amount_total === Math.round(Number(voucher.payment_amount) * 100),
  );
}

export function matchesVoucherCheckout(voucher: any, session: any, mode: "test" | "live") {
  return sameVoucherOrder(voucher, session) &&
    voucher.stripe_mode === mode && Boolean(voucher.is_test_mode) === (mode === "test") &&
    session.livemode === (mode === "live") && voucher.payment_source === "stripe" &&
    (!session.metadata.stripe_mode || session.metadata.stripe_mode === mode) &&
    (!session.metadata.test_mode || session.metadata.test_mode === String(mode === "test"));
}

// A link may time out after staff have accepted payment by another method.
// Never acknowledge a second payment as an abandoned checkout.
export function supersededVoucherFailure(voucher: any, session: any, eventType: string, mode: "test" | "live") {
  return sameVoucherOrder(voucher, session) && voucher.payment_source === "manual" &&
    voucher.payment_status === "paid" && voucher.stripe_mode === mode &&
    session.livemode === (mode === "live") && session.payment_status === "unpaid" &&
    (eventType === "checkout.session.expired" || eventType === "checkout.session.async_payment_failed");
}

export function validVoucherCheckout(
  session: any,
  voucherId: string,
  productId: string,
  amount: number,
  mode: "live" | "test" = "live",
) {
  return Boolean(
    session?.id && session.status === "open" &&
      session.url?.startsWith("https://") &&
      matchesVoucherCheckout({
        id: voucherId,
        product_id: productId,
        payment_amount: amount,
        stripe_mode: mode,
        is_test_mode: mode === "test",
        payment_source: "stripe",
        stripe_checkout_session_id: session.id,
      }, session, mode),
  );
}

export function voucherPriceFields(
  product: any,
  priceId: string,
  direct: boolean,
  mode: "live" | "test" = "live",
) {
  // A sandbox may have no saved prices. Use the same server-side amount
  // as direct checkout, never a price ID from the other mode.
  if (!direct && (priceId || mode === "live")) {
    return priceId ? { "line_items[0][price]": priceId } : null;
  }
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
