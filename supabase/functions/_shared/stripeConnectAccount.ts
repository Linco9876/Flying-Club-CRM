import { checkDirectAccount, directConfigured, validDirectSigningSecret } from "./directStripe.ts";
export const cleanStripeAccountId = (value: unknown) => String(value || "").trim();

export const isStripeAccountId = (value: string) => /^acct_[A-Za-z0-9_]+$/.test(value);

export const getConnectedStripeAccountId = async (adminClient: any, operation: "payment" | "reconcile" = "payment", expectedDirect?: boolean) => {
  const { data, error } = await adminClient
    .from("stripe_connect_settings")
    .select("stripe_user_id,scope,stripe_mode,livemode,direct_webhook_endpoint_id")
    .eq("id", true)
    .maybeSingle();

  if (error) throw error;

  const accountId = cleanStripeAccountId(data?.stripe_user_id);
  if (!isStripeAccountId(accountId)) return null;
  if (expectedDirect !== undefined && expectedDirect !== (data.scope === "direct")) return null;
  if (data.scope === "direct") {
    if (data.stripe_mode !== "live" || !data.livemode || !validDirectSigningSecret()) return null;
    const verified = await checkDirectAccount(undefined, operation === "payment", { accountId, endpointId: data.direct_webhook_endpoint_id });
    if (verified.id !== accountId) throw new Error("The Stripe key belongs to a different club account. Check Integrations.");
  } else if (data.stripe_mode === "live" && directConfigured()) {
    return null;
  }
  return accountId;
};

export const stripeHeaders = (
  secretKey: string,
  accountId?: string | null,
  extraHeaders: Record<string, string> = {},
) => {
  const direct = secretKey.startsWith("rk_live_");
  if (direct && (!accountId || !isStripeAccountId(accountId))) throw new Error("Link the club Stripe account first.");
  return {
    ...extraHeaders,
    Authorization: `Bearer ${secretKey}`,
    ...(accountId && !direct ? { "Stripe-Account": accountId } : {}),
  };
};

export const stripeIdempotencyKey = (...parts: Array<string | number | null | undefined>) => {
  const raw = parts
    .map((part) => String(part ?? "").trim())
    .filter(Boolean)
    .join(":")
    .replace(/[^A-Za-z0-9:_-]+/g, "-");

  return raw.slice(0, 255);
};

// Connect webhooks share a platform signing secret: signature alone does not identify the club.
export const assertStripeEventAccount = (event: { account?: unknown }, connectedAccountId: string | null) => {
  if (!connectedAccountId || !isStripeAccountId(connectedAccountId) || event.account !== connectedAccountId) {
    throw new Error("Stripe event does not belong to the connected club account.");
  }
};
