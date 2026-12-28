import { directConfigured } from "../_shared/directStripe.ts";
import { readFlightInvoicePolicy } from '../_shared/manualFlightInvoicePolicy.ts';
import { billingActionsEnabled } from '../_shared/billingActions.ts';
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import {
  corsHeadersForRequest,
  isAllowedBrowserOrigin,
} from "../_shared/edgeSecurity.ts";
import {
  deriveFinancialProviderCapabilities,
} from "../_shared/financialCapabilities.ts";
import {
  directCardPaymentsEnabled,
  getStripeModeSettings,
  getStripeSecretStatus,
} from "../_shared/stripeMode.ts";

Deno.serve(async (req: Request) => {
  const corsHeaders = corsHeadersForRequest(req, "POST, OPTIONS");
  const json = (body: Record<string, unknown>, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: {
        ...corsHeaders,
        "Content-Type": "application/json",
        "Cache-Control": "private, max-age=30",
      },
    });

  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  if (!isAllowedBrowserOrigin(req)) {
    return json({ error: "Origin is not allowed." }, 403);
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceRoleKey) {
      return json({ error: "Financial provider status is not configured." }, 503);
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const [
      { data: stripeConnection, error: stripeError },
      { data: xeroConnection, error: xeroError },
      stripeMode,
      { data: voucherSync, error: voucherSyncError },
    ] = await Promise.all([
      adminClient
        .from("stripe_connect_settings")
        .select("stripe_user_id,scope,livemode,voucher_checkout_enabled")
        .eq("id", true)
        .maybeSingle(),
      adminClient
        .from("xero_connection_settings")
        .select("tenant_id,expected_tenant_id,refresh_token,refresh_token_ciphertext,disconnected_at,connection_mode,posting_enabled,scope")
        .eq("id", true)
        .maybeSingle(),
      getStripeModeSettings(adminClient),
      adminClient.from("xero_sync_settings").select("sync_gift_vouchers,voucher_sync_enabled_at,manual_flight_posting_enabled,manual_flight_credit_enabled,manual_flight_delivery_enabled,flight_invoice_status_sync_enabled,flight_invoice_due_days,stripe_payment_account_code").eq("id", true).maybeSingle(),
    ]);
    if (stripeError) throw stripeError;
    if (xeroError) throw xeroError;
    if (voucherSyncError) throw voucherSyncError;

    const stripeSecrets = getStripeSecretStatus();
    const direct = stripeMode.mode === "live" && directConfigured();
    const compatible = direct ? stripeConnection?.scope === "direct" && stripeConnection.livemode === true
      : stripeConnection?.scope !== "direct";
    const activeStripeSecrets = stripeSecrets[stripeMode.mode];
    const xeroConfigured = Boolean(
      Deno.env.get("XERO_CLIENT_ID") &&
        Deno.env.get("XERO_CLIENT_SECRET") &&
        Deno.env.get("XERO_TOKEN_ENCRYPTION_KEY"),
    );

    const { data: flightControls, error: flightControlsError } = await adminClient.from("financial_operation_controls").select("flight_invoicing_enabled,flight_prepaid_allocation_enabled").eq("id",true).single();
    if (flightControlsError) throw flightControlsError;
    return json({ ...deriveFinancialProviderCapabilities({
      billingActionsEnabled: await billingActionsEnabled(adminClient),
      stripeAccountId: stripeConnection?.stripe_user_id,
      directStripe: direct && compatible,
      cardPaymentsEnabled: !direct || !compatible || await directCardPaymentsEnabled(adminClient),
      voucherCheckoutEnabled: stripeConnection?.voucher_checkout_enabled,
      stripeConfigured: Boolean(
        compatible && activeStripeSecrets.secretKey &&
          activeStripeSecrets.webhookSecret,
      ),
      stripeMode: stripeMode.mode,
      xeroTenantId: xeroConnection?.tenant_id,
      xeroExpectedTenantId: xeroConnection?.expected_tenant_id,
      xeroHasRefreshToken: Boolean(
        xeroConnection?.refresh_token_ciphertext ||
          xeroConnection?.refresh_token,
      ),
      xeroDisconnected: Boolean(xeroConnection?.disconnected_at),
      xeroConfigured,
      xeroVoucherSyncEnabled: Boolean(voucherSync?.sync_gift_vouchers && voucherSync.voucher_sync_enabled_at),
      xeroPostingEnabled: Boolean(xeroConnection?.posting_enabled),
      xeroScope: xeroConnection?.scope,
      xeroConnectionMode: xeroConnection?.connection_mode || "disconnected",
    }), flightInvoicePolicy: {
      ...readFlightInvoicePolicy(voucherSync ?? undefined),
      xeroPostingEnabled: Boolean(xeroConnection?.posting_enabled && xeroConnection.connection_mode === 'posting'),
      stripeDeliveryConfigured: Boolean(voucherSync?.stripe_payment_account_code && Deno.env.get('BREVO_API_KEY')),
    }, flightInvoicingEnabled: flightControls.flight_invoicing_enabled === true, flightPrepaidAllocationEnabled: flightControls.flight_prepaid_allocation_enabled === true });
  } catch (error) {
    console.error("financial-provider-status error:", error);
    return json({
      error: error instanceof Error
        ? error.message
        : "Could not determine financial provider status.",
    }, 500);
  }
});
