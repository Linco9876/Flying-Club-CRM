import { checkDirectAccount, directConfigured, directStripeEvents, directStripeIdentity, inspectDirectStripe, voucherPriceFields } from "../_shared/directStripe.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import {
  getActiveStripeMode,
  getStripeConnectClientIdForMode,
  getStripeModeSettings,
  getStripeSecretKeyForMode,
  getStripeSecretStatus,
  stripePriceIdForMode,
} from "../_shared/stripeMode.ts";
import { authenticateAal2AdminOrWorker } from "../_shared/edgeSecurity.ts";
import { getConnectedStripeAccountId, stripeHeaders } from "../_shared/stripeConnectAccount.ts";
import { voucherCheckoutEnabled } from "../_shared/voucherCheckout.ts";

type SupabaseAdminClient = any;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

const redirect = (url: string) =>
  new Response(null, {
    status: 302,
    headers: { ...corsHeaders, Location: url },
  });

const isAdminRole = (role: string) => role === "admin";

const appUrl = () =>
  (Deno.env.get("PUBLIC_SITE_URL") || Deno.env.get("SITE_URL") || "https://portal.bendigoflyingclub.com.au").replace(/\/$/, "");

const callbackUrl = (supabaseUrl: string) => `${supabaseUrl.replace(/\/$/, "")}/functions/v1/stripe-connect`;

const settingsUrl = (params: Record<string, string>) => {
  const url = new URL(`${appUrl()}/settings`);
  url.searchParams.set("tab", "integrations");
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.toString();
};

const cleanStripeId = (value: unknown) => String(value || "").trim();

type AdminAuthResult =
  | { ok: true; userId: string }
  | { ok: false; error: string; status: number };

const authenticateAdmin = async ({
  req,
  supabaseUrl,
  anonKey,
  adminClient,
}: {
  req: Request;
  supabaseUrl: string;
  anonKey: string;
  adminClient: SupabaseAdminClient;
}): Promise<AdminAuthResult> => {
  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return { ok: false, error: "No authorization header", status: 401 };

  const callerClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: { user: callerUser }, error: callerError } = await callerClient.auth.getUser();
  if (callerError || !callerUser) return { ok: false, error: "Unauthorized", status: 401 };

  const [{ data: roles, error: rolesError }, { data: profile, error: profileError }] = await Promise.all([
    adminClient.from("user_roles").select("role").eq("user_id", callerUser.id),
    adminClient.from("users").select("role").eq("id", callerUser.id).maybeSingle(),
  ]);
  if (rolesError) return { ok: false, error: rolesError.message, status: 500 };
  if (profileError) return { ok: false, error: profileError.message, status: 500 };

  const callerIsAdmin = isAdminRole(String(profile?.role || "")) ||
    (roles || []).some((row: any) => isAdminRole(String(row.role)));
  if (!callerIsAdmin) return { ok: false, error: "Only admins can link Stripe", status: 403 };

  return { ok: true, userId: callerUser.id };
};

const stripeFormPost = async (url: string, form: URLSearchParams, secretKey: string) => {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secretKey}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: form,
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(body?.error?.message || `Stripe request failed with HTTP ${response.status}`);
  }
  return body;
};

const getStatus = async (adminClient: SupabaseAdminClient, supabaseUrl: string) => {
  const { data, error } = await adminClient
    .from("stripe_connect_settings")
    .select("stripe_user_id,scope,livemode,connected_at,updated_at,stripe_mode,allow_test_mode_xero_sync")
    .eq("id", true)
    .maybeSingle();

  if (error) throw error;

  const modeSettings = await getStripeModeSettings(adminClient);
  const secrets = getStripeSecretStatus();
  const activeSecrets = secrets[modeSettings.mode];
  const linked = /^acct_[A-Za-z0-9_]+$/.test(
    String(data?.stripe_user_id || "").trim(),
  );
  const direct = data?.scope === "direct" || (!linked && modeSettings.mode === "live" && directConfigured());
  const compatible = direct === (modeSettings.mode === "live" && directConfigured());
  const ready = compatible && activeSecrets.secretKey && activeSecrets.webhookSecret;
  const configured = ready && (direct || Boolean(getStripeConnectClientIdForMode(modeSettings.mode)));
  return {
    connected: linked,
    direct, directEvents: directStripeEvents,
    voucherCheckoutEnabled: linked && await voucherCheckoutEnabled(adminClient),
    paymentsConfigured: ready,
    accountId: data?.stripe_user_id || null,
    scope: data?.scope || null,
    livemode: Boolean(data?.livemode),
    connectedAt: data?.connected_at || null,
    updatedAt: data?.updated_at || null,
    stripeMode: modeSettings.mode,
    allowTestModeXeroSync: modeSettings.allowTestModeXeroSync,
    testCredentialsConfigured: secrets.test.configured,
    liveCredentialsConfigured: secrets.live.configured,
    activeModeConfigured: activeSecrets.secretKey,
    activePublishableKeyConfigured: activeSecrets.publishableKey,
    activeWebhookConfigured: activeSecrets.webhookSecret,
    configured,
    hasClientId: Boolean(getStripeConnectClientIdForMode(modeSettings.mode)),
    hasSecretKey: activeSecrets.secretKey,
    callbackUrl: callbackUrl(supabaseUrl),
  };
};

const inspectClub = async (adminClient: SupabaseAdminClient, url: string) => {
  const identity = await directStripeIdentity(adminClient, url);
  return inspectDirectStripe(url, undefined, identity);
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    if (req.method === "GET") {
      const url = new URL(req.url);
      const error = url.searchParams.get("error");
      const errorDescription = url.searchParams.get("error_description");
      const state = url.searchParams.get("state");
      const code = url.searchParams.get("code");

      if (error) {
        return redirect(settingsUrl({
          stripe_connect: "error",
          stripe_error: errorDescription || error,
        }));
      }

      if (!state || !code) {
        return redirect(settingsUrl({
          stripe_connect: "error",
          stripe_error: "Stripe did not return a valid connection code.",
        }));
      }

      const { data: oauthState, error: stateError } = await adminClient
        .from("stripe_connect_oauth_states")
        .select("id,requested_by,expires_at,used_at")
        .eq("state", state)
        .maybeSingle();

      if (stateError || !oauthState || oauthState.used_at || new Date(oauthState.expires_at).getTime() < Date.now()) {
        return redirect(settingsUrl({
          stripe_connect: "error",
          stripe_error: "The Stripe link request expired. Please try again.",
        }));
      }

      let stripeSecretKey = "";
      try {
        const requestedMode = state.startsWith("live:") ? "live" : state.startsWith("test:") ? "test" : null;
        if (!requestedMode || requestedMode !== (await getStripeModeSettings(adminClient)).mode) {
          throw new Error("Stripe mode changed during connection. Start again from Settings.");
        }
        if (requestedMode === "live" && directConfigured()) throw new Error("Use direct Stripe setup in Integrations.");
        stripeSecretKey = getStripeSecretKeyForMode(requestedMode);
      } catch (error) {
        return redirect(settingsUrl({
          stripe_connect: "error",
          stripe_error: error instanceof Error ? error.message : "Stripe secret key is not configured.",
        }));
      }

      // A link started by a removed administrator must not retain administrative authority.
      const [{ data: owner, error: ownerError }, { data: ownerRoles, error: ownerRolesError }] = await Promise.all([
        adminClient.from("users").select("role").eq("id", oauthState.requested_by).maybeSingle(),
        adminClient.from("user_roles").select("role").eq("user_id", oauthState.requested_by),
      ]);
      if (ownerError || ownerRolesError || !owner || !(owner.role === "admin" || ownerRoles?.some((row: any) => row.role === "admin"))) {
        return redirect(settingsUrl({ stripe_connect: "error", stripe_error: "An active administrator must start the Stripe connection." }));
      }
      // Consume state atomically before exchanging the single-use authorization code.
      const { data: claimed, error: claimError } = await adminClient.from("stripe_connect_oauth_states")
        .update({ used_at: new Date().toISOString() }).eq("id", oauthState.id)
        .is("used_at", null).gt("expires_at", new Date().toISOString()).select("id").maybeSingle();
      if (claimError || !claimed) return redirect(settingsUrl({ stripe_connect: "error", stripe_error: "This connection request has already been used or expired. Start again." }));

      const form = new URLSearchParams();
      form.set("grant_type", "authorization_code");
      form.set("code", code);

      const token = await stripeFormPost("https://connect.stripe.com/oauth/token", form, stripeSecretKey);
      const stripeUserId = cleanStripeId(token?.stripe_user_id);
      if (!/^acct_[A-Za-z0-9_]+$/.test(stripeUserId)) {
        throw new Error("Stripe did not return a connected account ID.");
      }

      if (Boolean(token?.livemode) !== state.startsWith("live:")) throw new Error("Stripe returned credentials for the wrong mode. Connection was not saved.");
      const { error: upsertError } = await adminClient
        .from("stripe_connect_settings")
        .upsert({
          id: true,
          stripe_user_id: stripeUserId,
          direct_webhook_endpoint_id: null,
          stripe_publishable_key: cleanStripeId(token?.stripe_publishable_key) || null,
          scope: cleanStripeId(token?.scope) || null,
          livemode: Boolean(token?.livemode),
          stripe_mode: token?.livemode ? "live" : "test",
          connected_by: oauthState.requested_by || null,
          connected_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }, { onConflict: "id" });

      if (upsertError) throw upsertError;



      return redirect(settingsUrl({ stripe_connect: "success" }));
    }

    if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || "");

    // Read-only post-deployment check. Workers cannot link an account and
    // never receive identifiers, configuration values or provider responses.
    if (action === "verify-direct-setup") {
      const worker = await authenticateAal2AdminOrWorker({
        req, supabaseUrl, anonKey, adminClient, allowWorker: true,
      });
      if (!worker.ok || worker.actorType !== "worker") return json({ verified: false }, 403);
      try {
        const status = await getStatus(adminClient, supabaseUrl);
        if (!status.direct || !status.configured || status.stripeMode !== "live") {
          return json({ verified: false, stage: "configuration" }, 409);
        }
        const verified = await inspectClub(adminClient, supabaseUrl);
        if (status.connected && status.accountId !== verified.id) {
          return json({ verified: false, stage: "identity" }, 409);
        }
        const ready = await checkDirectAccount(undefined, true, {
          accountId: verified.id, endpointId: verified.endpointId,
        }).catch(() => null);
        return json({ verified: true, linked: status.connected, paymentReadiness: ready?.id === verified.id });
      } catch {
        return json({ verified: false, stage: "verification" }, 409);
      }
    }

    const auth = await authenticateAdmin({ req, supabaseUrl, anonKey, adminClient });
    if (!auth.ok) return json({ error: auth.error }, auth.status);

    if (action === "status") {
      return json(await getStatus(adminClient, supabaseUrl));
    }

    if (action === "check-direct" || action === "connect-direct") {
      const admin = await authenticateAal2AdminOrWorker({
        req, supabaseUrl, anonKey, adminClient, mfaPurpose: "direct Stripe connection",
      });
      if (!admin.ok) return json({ error: admin.error }, admin.status);
      const status = await getStatus(adminClient, supabaseUrl);
      if (status.stripeMode !== "live" || status.connected || !status.direct || !status.configured) {
        return json({ error: "Refresh Stripe settings and check the two direct account secrets." }, 409);
      }
      const account = await inspectClub(adminClient, supabaseUrl).catch(error => ({ error: error.message }));
      if ("error" in account) return json(account, 409);
      if (action === "check-direct") return json({ account: { id: account.id, name: account.name } });
      if (body.expectedAccountId !== account.id || body.confirm !== true) {
        return json({ error: "Check and confirm the Stripe account before linking." }, 409);
      }
      const now = new Date().toISOString();
      const { data, error } = await adminClient.from("stripe_connect_settings").update({
        direct_webhook_endpoint_id: account.endpointId,
        stripe_user_id: account.id, scope: "direct", livemode: true, stripe_publishable_key: null,
        connected_by: admin.userId, connected_at: now, updated_at: now,
        allow_test_mode_xero_sync: false, voucher_checkout_enabled: false,
      }).eq("id", true).eq("stripe_mode", "live").is("stripe_user_id", null).select("id").maybeSingle();
      if (error) throw error;
      if (!data) return json({ error: "Stripe settings changed. Refresh and try again." }, 409);
      return json(await getStatus(adminClient, supabaseUrl));
    }

    if (action === "set-voucher-checkout") {
      const admin = await authenticateAal2AdminOrWorker({
        req, supabaseUrl, anonKey, adminClient, mfaPurpose: "voucher checkout settings",
      });
      if (!admin.ok) return json({ error: admin.error }, admin.status);

      if (typeof body.enabled !== "boolean") return json({ error: "Choose whether to enable voucher checkout." }, 400);
      const mode = await getStripeModeSettings(adminClient);
      const accountId = body.enabled ? await getConnectedStripeAccountId(adminClient) : null;

      if (body.enabled) {
        if (!accountId || body.expectedAccountId !== accountId || body.expectedMode !== mode.mode) {
          return json({ error: "Connect the club Stripe account and refresh its status before enabling checkout." }, 409);
        }
        if (!Deno.env.get("TRIAL_VOUCHER_INTERNAL_SECRET") || !Deno.env.get("BREVO_API_KEY")) {
          return json({ error: "Configure voucher delivery before accepting payments." }, 409);
        }

        let activeMode: Awaited<ReturnType<typeof getActiveStripeMode>>;
        try {
          activeMode = await getActiveStripeMode(adminClient, "setup");
        } catch (error) {
          return json({ error: error instanceof Error ? error.message : "Stripe is missing checkout credentials." }, 409);
        }
        if (activeMode.mode !== mode.mode) return json({ error: "Stripe mode changed. Refresh its status and try again." }, 409);

        const headers = stripeHeaders(activeMode.secretKey, accountId);
        const direct = activeMode.mode === "live" && directConfigured();
        if (direct) {
          const verified = await inspectClub(adminClient, supabaseUrl).catch(error => ({ error: error.message }));
          if ("error" in verified) return json(verified, 409);
          if (verified.id !== accountId) return json({ error: "Check the club account before enabling checkout." }, 409);
        } else {
          const accountResponse = await fetch("https://api.stripe.com/v1/account", { headers });
          const account = await accountResponse.json().catch(() => null);
          if (!accountResponse.ok || account?.id !== accountId || account?.charges_enabled !== true) {
            return json({ error: "Stripe could not confirm that the linked club account can take payments." }, 409);
          }
        }

        const { data: products, error: productError } = await adminClient.from("trial_flight_voucher_products")
          .select("name,duration_minutes,price,stripe_live_price_id,stripe_test_price_id,is_active").eq("is_active", true);
        if (productError) throw productError;

        const saleProducts = (products || []).filter((product: any) => Number(product.price) > 0);
        if (!saleProducts.length) return json({ error: "Add an active voucher for sale before enabling checkout." }, 409);

        for (const product of saleProducts) {
          if (direct) {
            if (!voucherPriceFields(product, "", true)) return json({ error: "Check the voucher name, duration and price." }, 409);
            continue;
          }
          const priceId = stripePriceIdForMode(product, mode.mode);
          const response = /^price_[A-Za-z0-9_]+$/.test(priceId)
            ? await fetch(`https://api.stripe.com/v1/prices/${priceId}`, { headers })
            : null;
          const price = await response?.json().catch(() => null);
          if (!response?.ok || price?.active !== true || price?.livemode !== !activeMode.isTestMode ||
              price.currency !== "aud" || price.type !== "one_time" || price.unit_amount !== Math.round(Number(product.price) * 100)) {
            return json({ error: `${product.name}, ${product.duration_minutes} minutes needs a verified Stripe checkout price.` }, 409);
          }
        }
      }

      let update = adminClient.from("stripe_connect_settings").update({
        voucher_checkout_enabled: body.enabled,
        updated_at: new Date().toISOString(),
      }).eq("id", true);
      if (body.enabled) update = update.eq("stripe_user_id", accountId).eq("stripe_mode", mode.mode);
      const { data: saved, error: saveError } = await update.select("id").maybeSingle();
      if (saveError) throw saveError;
      if (!saved) return json({ error: "Stripe connection changed. Refresh its status and try again." }, 409);

      return json(await getStatus(adminClient, supabaseUrl));
    }

    if (action === "start") {
      const status = await getStatus(adminClient, supabaseUrl);
      if (status.connected || status.direct) return json({ error: "Refresh Stripe settings before linking." }, 409);
      try {
        await getActiveStripeMode(adminClient, "setup");
      } catch (error) {
        return json({
          error: error instanceof Error ? error.message : "Stripe Connect is not configured yet.",
          configured: false,
          callbackUrl: callbackUrl(supabaseUrl),
        }, 503);
      }

      const mode = await getStripeModeSettings(adminClient);
      const clientId = getStripeConnectClientIdForMode(mode.mode);
      if (!clientId) return json({ error: "Stripe Connect client ID is missing. Add it before connecting the existing club account." }, 503);
      const state = `${mode.mode}:${crypto.randomUUID()}:${crypto.randomUUID()}`;
      const { error: insertError } = await adminClient.from("stripe_connect_oauth_states").insert({
        state, requested_by: auth.userId, redirect_to: settingsUrl({}),
        expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      });
      if (insertError) throw insertError;
      const authorizeUrl = new URL("https://connect.stripe.com/oauth/authorize");
      authorizeUrl.search = new URLSearchParams({
        response_type: "code", client_id: clientId, scope: "read_write",
        redirect_uri: callbackUrl(supabaseUrl), state,
      }).toString();
      return json({ url: authorizeUrl.toString(), callbackUrl: callbackUrl(supabaseUrl) });
    }

    if (action === "disconnect") {
      const { data: existing, error: existingError } = await adminClient
        .from("stripe_connect_settings")
        .select("stripe_user_id,scope")
        .eq("id", true)
        .maybeSingle();
      if (existingError) throw existingError;

      const activeMode = await getStripeModeSettings(adminClient);
      const clientId = getStripeConnectClientIdForMode(activeMode.mode);
      let stripeSecretKey = "";
      try {
        stripeSecretKey = getStripeSecretKeyForMode(activeMode.mode);
      } catch {
        stripeSecretKey = "";
      }
      let deauthorized = false;

      if (existing?.scope === "direct") {
        const admin = await authenticateAal2AdminOrWorker({ req, supabaseUrl, anonKey, adminClient, mfaPurpose: "Stripe disconnection" });
        if (!admin.ok) return json({error: admin.error}, admin.status);
      }
      if (existing?.scope !== "direct" && existing?.stripe_user_id && clientId && stripeSecretKey.startsWith("sk_")) {
        try {
          const form = new URLSearchParams();
          form.set("client_id", clientId);
          form.set("stripe_user_id", existing.stripe_user_id);
          await stripeFormPost("https://connect.stripe.com/oauth/deauthorize", form, stripeSecretKey);
          deauthorized = true;
        } catch (error) {
          console.warn("Stripe deauthorize failed, disconnecting CRM record only:", error);
        }
      }

      const { error: updateError } = await adminClient
        .from("stripe_connect_settings")
        .upsert({
          id: true,
          stripe_user_id: null,
          direct_webhook_endpoint_id: null,
          stripe_publishable_key: null,
          scope: null,
          livemode: false,
          stripe_mode: existing?.scope === "direct" ? "live" : "test",
          connected_by: null,
          connected_at: null,
          updated_at: new Date().toISOString(),
        }, { onConflict: "id" });
      if (updateError) throw updateError;

      return json({ disconnected: true, deauthorized });
    }

    if (action === "set-mode") {
      const requestedMode = body.mode === "test" ? "test" : body.mode === "live" ? "live" : null;
      if (!requestedMode) return json({ error: "Stripe mode must be test or live." }, 400);

      const currentMode = await getStripeModeSettings(adminClient);
      const status = await getStatus(adminClient, supabaseUrl);
      if (status.connected && (status.direct || requestedMode === "live" && directConfigured())) {
        return json({ error: "Disconnect the current Stripe account before changing connection type." }, 409);
      }
      if (currentMode.mode === "test" && requestedMode === "live" && body.confirmLiveSwitch !== true) {
        return json({ error: "Admin confirmation is required before switching Stripe back to Live mode." }, 409);
      }

      const { error: upsertError } = await adminClient
        .from("stripe_connect_settings")
        .upsert({
          id: true,
          stripe_mode: requestedMode,
          allow_test_mode_xero_sync: Boolean(body.allowTestModeXeroSync),
          mode_updated_by: auth.userId,
          mode_updated_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }, { onConflict: "id" });
      if (upsertError) throw upsertError;

      return json(await getStatus(adminClient, supabaseUrl));
    }

    return json({ error: "Unknown action" }, 400);
  } catch (error) {
    console.error("stripe-connect error:", error);
    return json({ error: error instanceof Error ? error.message : "Stripe connection failed" }, 500);
  }
});
