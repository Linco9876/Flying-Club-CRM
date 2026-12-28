import { directConfigured, directKey, directSigningSecret, validDirectKey, validDirectSigningSecret } from "./directStripe.ts";
export type StripeMode = "test" | "live";

export interface StripeModeSettings {
  mode: StripeMode;
  allowTestModeXeroSync: boolean;
}

const cleanMode = (value: unknown): StripeMode => value === "live" ? "live" : "test";

export const isTestStripeMode = (mode: StripeMode) => mode === "test";

export const stripePriceIdForMode = (product: any, mode: StripeMode) => {
  const value = mode === "test" ? product?.stripe_test_price_id : product?.stripe_live_price_id;
  return typeof value === "string" ? value.trim() : "";
};

export const getStripeModeSettings = async (adminClient: any): Promise<StripeModeSettings> => {
  const { data, error } = await adminClient
    .from("stripe_connect_settings")
    .select("stripe_mode,allow_test_mode_xero_sync")
    .eq("id", true)
    .maybeSingle();

  if (error) throw error;

  return {
    mode: cleanMode(data?.stripe_mode),
    allowTestModeXeroSync: Boolean(data?.allow_test_mode_xero_sync),
  };
};

export const getStripeSecretKeyForMode = (mode: StripeMode) => {
  if (mode === "live" && directConfigured()) {
    if (!validDirectKey()) throw Object.assign(new Error("The restricted club Stripe key is missing or invalid."), { status: 503 });
    return directKey();
  }
  const key = Deno.env.get(mode === "test" ? "STRIPE_TEST_SECRET_KEY" : "STRIPE_LIVE_SECRET_KEY");
  if (!key || !key.startsWith(`sk_${mode}_`)) {
    throw Object.assign(
      new Error(
        mode === "test"
          ? "Stripe Test Mode is active, but STRIPE_TEST_SECRET_KEY is not configured."
          : "Stripe Live Mode is active, but STRIPE_LIVE_SECRET_KEY is not configured.",
      ),
      { status: 503 },
    );
  }
  return key;
};

export const getStripeConnectClientIdForMode = (mode: StripeMode) =>
  Deno.env.get(mode === "test" ? "STRIPE_TEST_CONNECT_CLIENT_ID" : "STRIPE_LIVE_CONNECT_CLIENT_ID") || Deno.env.get("STRIPE_CONNECT_CLIENT_ID") || null;

export const getStripePublishableKeyForMode = (mode: StripeMode) =>
  Deno.env.get(mode === "test" ? "STRIPE_TEST_PUBLISHABLE_KEY" : "STRIPE_LIVE_PUBLISHABLE_KEY") || null;

export const getStripeWebhookSecretForMode = (mode: StripeMode) =>
  mode === "live" && directConfigured() ? (validDirectSigningSecret() ? directSigningSecret() : null) :
  Deno.env.get(mode === "test" ? "STRIPE_TEST_WEBHOOK_SECRET" : "STRIPE_LIVE_WEBHOOK_SECRET") || null;

export const getStripeSecretStatus = () => {
  const testSecret = Boolean(Deno.env.get("STRIPE_TEST_SECRET_KEY")?.startsWith("sk_test_"));
  const liveSecret = directConfigured() ? validDirectKey() : Boolean(Deno.env.get("STRIPE_LIVE_SECRET_KEY")?.startsWith("sk_live_"));
  const testWebhook = Boolean(Deno.env.get("STRIPE_TEST_WEBHOOK_SECRET"));
  const liveWebhook = Boolean(getStripeWebhookSecretForMode("live"));
  const testPublishable = Boolean(Deno.env.get("STRIPE_TEST_PUBLISHABLE_KEY"));
  const livePublishable = Boolean(Deno.env.get("STRIPE_LIVE_PUBLISHABLE_KEY"));

  return {
    test: {
      secretKey: testSecret,
      webhookSecret: testWebhook,
      publishableKey: testPublishable,
      configured: testSecret && testWebhook && testPublishable,
    },
    live: {
      secretKey: liveSecret,
      webhookSecret: liveWebhook,
      publishableKey: livePublishable,
      configured: liveSecret && liveWebhook && (directConfigured() || livePublishable),
    },
  };
};

export const getActiveStripeMode = async (adminClient: any, purpose: "card" | "voucher" | "setup" | "reconcile" = "card") => {
  const settings = await getStripeModeSettings(adminClient);
  const secretKey = getStripeSecretKeyForMode(settings.mode);
  if (!getStripeWebhookSecretForMode(settings.mode)) throw Object.assign(new Error("Stripe payment confirmations are not configured for this mode. Configure the webhook before taking payments."), { status: 503 });
  if (purpose === "card" && secretKey.startsWith("rk_live_") && !await directCardPaymentsEnabled(adminClient)) {
    throw Object.assign(new Error("Enable Stripe Card Payment in Billing & Rates first."), { status: 409 });
  }
  return { ...settings, secretKey, isTestMode: settings.mode === "test" };
};

export async function directCardPaymentsEnabled(adminClient: any) {
  const { data, error } = await adminClient.from("payment_methods").select("active").eq("system_key", "stripe_card").maybeSingle();
  if (error) throw error;
  return data?.active === true;
}

export const addStripeModeMetadata = (form: URLSearchParams, mode: StripeMode) => {
  if (mode === "live" && directConfigured() && form.get("mode") === "payment") {
    form.set("payment_intent_data[metadata][bfc_portal]", "1");
  }
  form.set("metadata[stripe_mode]", mode);
  form.set("metadata[test_mode]", mode === "test" ? "true" : "false");
};

export const stripeModeColumns = (mode: StripeMode) => ({
  stripe_mode: mode,
  is_test_mode: mode === "test",
});

export const testModeSubject = (mode: StripeMode, subject: string) =>
  mode === "test" && !subject.startsWith("[TEST]") ? `[TEST] ${subject}` : subject;
