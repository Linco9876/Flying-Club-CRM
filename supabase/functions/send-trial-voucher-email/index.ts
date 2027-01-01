import { voucherExpired } from "../_shared/trialVoucherTerms.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { voucherMail } from "../_shared/trialVoucherMail.ts";
import { sendTrialMail } from "../_shared/sendTrialMail.ts";

type SupabaseAdminClient = any;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

const isStaffRole = (role: string) => ["admin", "senior_instructor", "instructor"].includes(role);

const resolveDelivery = (voucher: any) => {
  const to = voucher.send_to_recipient ? voucher.recipient_email : voucher.purchaser_email;
  const toName = voucher.send_to_recipient ? voucher.recipient_name : voucher.purchaser_name;
  return { to, toName };
};

const isMissingEmailClaimColumn = (error: unknown) => {
  const message = error && typeof error === "object" && "message" in error
    ? String((error as { message?: unknown }).message || "")
    : String(error || "");
  return /email_delivery_claimed_at|schema cache|column/i.test(message);
};

const claimVoucherEmailDelivery = async (
  adminClient: SupabaseAdminClient,
  voucherId: string,
  deliveryRevision: number,
) => {
  const staleClaimCutoff = new Date(Date.now() - 15 * 60_000).toISOString();
  const { data, error } = await adminClient
    .from("trial_flight_vouchers")
    .update({
      email_delivery_claimed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", voucherId)
    .eq("delivery_revision", deliveryRevision)
    .in("status", ["issued", "redeemed", "booked"])
    .in("payment_status", ["manual", "paid", "waived"])
    .is("delivered_at", null)
    .or(`email_delivery_claimed_at.is.null,email_delivery_claimed_at.lt.${staleClaimCutoff}`)
    .select("id")
    .maybeSingle();

  if (error) throw error;
  return Boolean(data?.id);
};

const releaseVoucherEmailDeliveryClaim = async (
  adminClient: SupabaseAdminClient,
  voucherId: string,
) => {
  const { error } = await adminClient
    .from("trial_flight_vouchers")
    .update({
      email_delivery_claimed_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", voucherId)
    .is("delivered_at", null);

  if (error && !isMissingEmailClaimColumn(error)) {
    throw error;
  }
};

type StaffAuthResult =
  | { ok: true; userId: string }
  | { ok: false; error: string; status: number };

const hasValidInternalSecret = (req: Request) => {
  const configuredSecret = Deno.env.get("TRIAL_VOUCHER_INTERNAL_SECRET");
  const suppliedSecret = req.headers.get("x-internal-secret");
  return Boolean(configuredSecret && suppliedSecret && suppliedSecret === configuredSecret);
};

const sha256Hex = async (value: string) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
};

const getStoredCronSecretHash = async (adminClient: SupabaseAdminClient) => {
  const { data, error } = await adminClient
    .from("trial_voucher_cron_auth")
    .select("secret_hash")
    .eq("id", true)
    .maybeSingle();

  if (error) {
    console.error("Failed to read trial voucher cron auth hash:", error.message);
    return null;
  }

  return typeof data?.secret_hash === "string" ? data.secret_hash : null;
};

const hasValidCronSecret = async (req: Request, body: any, adminClient: SupabaseAdminClient) => {
  // The database scheduler can only run the due queue, never send-one.
  const worker = Deno.env.get("PUSH_WORKER_SECRET");
  if (worker && req.headers.get("x-push-worker-secret") === worker) return true;
  const suppliedSecret = req.headers.get("x-cron-secret") || String(body.cronSecret || "");
  if (!suppliedSecret) return false;

  const configuredSecret = Deno.env.get("TRIAL_VOUCHER_CRON_SECRET");
  if (configuredSecret && suppliedSecret === configuredSecret) return true;

  const storedHash = await getStoredCronSecretHash(adminClient);
  if (!storedHash) return false;

  return await sha256Hex(suppliedSecret) === storedHash;
};

const authenticateStaff = async ({
  req,
  supabaseUrl,
  anonKey,
  adminClient,
}: {
  req: Request;
  supabaseUrl: string;
  anonKey: string;
  adminClient: SupabaseAdminClient;
}): Promise<StaffAuthResult> => {
  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return { ok: false, error: "No authorization header", status: 401 };

  const callerClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: { user: callerUser }, error: callerError } = await callerClient.auth.getUser();
  if (callerError || !callerUser) return { ok: false, error: "Unauthorized", status: 401 };

  const [{ data: callerRoles, error: rolesError }, { data: callerProfile, error: profileError }] = await Promise.all([
    adminClient.from("user_roles").select("role").eq("user_id", callerUser.id),
    adminClient.from("users").select("role").eq("id", callerUser.id).maybeSingle(),
  ]);
  if (rolesError) return { ok: false, error: rolesError.message, status: 500 };
  if (profileError) return { ok: false, error: profileError.message, status: 500 };

  const callerIsStaff = isStaffRole(String(callerProfile?.role || "")) ||
    (callerRoles || []).some((row: any) => isStaffRole(String(row.role)));
  if (!callerIsStaff) return { ok: false, error: "Only staff can send voucher emails", status: 403 };

  return { ok: true, userId: callerUser.id };
};

const sendVoucherEmail = async ({
  adminClient,
  voucher,
}: {
  adminClient: SupabaseAdminClient;
  voucher: any;
}) => {
  if (["pending", "failed", "refunded"].includes(voucher.payment_status)) return { sent: false, error: "Payment is not confirmed." };
  if (voucherExpired(voucher)) return { sent: false, error: "This voucher has expired." };
  if (!["issued", "redeemed", "booked"].includes(String(voucher.status || ""))) {
    return { sent: false, error: "Voucher email can only be sent after the voucher is issued." };
  }

  const product = voucher.trial_flight_voucher_products;
  const { to, toName } = resolveDelivery(voucher);
  if (!to) return { sent: false, error: "Voucher has no delivery email address" };

  if (!voucher.delivered_at) {
    const claimed = await claimVoucherEmailDelivery(adminClient, voucher.id, voucher.delivery_revision);
    if (!claimed) {
      return {
        sent: false,
        skipped: true,
        error: "Voucher delivery changed or sending has already started. Refresh to check its status.",
      };
    }
  }

  const origin = String(Deno.env.get("PUBLIC_SITE_URL") || "https://portal.bendigoflyingclub.com.au").replace(/\/$/, "");
  const redeemUrl = `${origin}/trial-flight-voucher?voucherCode=${encodeURIComponent(voucher.code)}`;
  const result = await sendTrialMail({
    to, name: toName, test: voucher.is_test_mode || voucher.stripe_mode === "test",
    subject: product.email_subject || "Your Bendigo Flying Club trial flight voucher",
    content: voucherMail(voucher, product, toName || "", redeemUrl),
  });
  if (!result.sent) {
    await releaseVoucherEmailDeliveryClaim(adminClient, voucher.id);
    return { sent: false, error: result.error || "Email could not be sent" };
  }

  const deliveredAt = new Date().toISOString();
  const { error: deliveredError } = await adminClient
    .from("trial_flight_vouchers")
    .update({
      delivered_at: deliveredAt,
      email_delivery_claimed_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", voucher.id);

  if (deliveredError) {
    if (!isMissingEmailClaimColumn(deliveredError)) throw deliveredError;

    const { error: fallbackDeliveredError } = await adminClient
      .from("trial_flight_vouchers")
      .update({
        delivered_at: deliveredAt,
        updated_at: new Date().toISOString(),
      })
      .eq("id", voucher.id);

    if (fallbackDeliveredError) throw fallbackDeliveredError;
  }

  return { sent: true, to, redeemUrl };
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const body = await req.json();
    const action = String(body.action || "send-one");

    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    if (action === "send-due") {
      if (!(await hasValidCronSecret(req, body, adminClient))) {
        const staffAuth = await authenticateStaff({ req, supabaseUrl, anonKey, adminClient });
        if (!staffAuth.ok) return json({ error: staffAuth.error }, staffAuth.status);
      }

      const loadDueVouchers = async (includeClaimFilter: boolean) => {
        let query = adminClient
          .from("trial_flight_vouchers")
          .select("*, trial_flight_voucher_products(*)")
          .eq("send_to_recipient", true)
          .in("payment_status", ["manual", "paid", "waived"])
          .neq("checkout_intent", "book_now")
          .is("delivered_at", null)
          .in("status", ["issued", "redeemed", "booked"])
          .not("recipient_delivery_at", "is", null)
          .lte("recipient_delivery_at", new Date().toISOString())
          .order("recipient_delivery_at", { ascending: true })
          .limit(25);

        if (includeClaimFilter) {
          const staleClaimCutoff = new Date(Date.now() - 15 * 60_000).toISOString();
          query = query.or(`email_delivery_claimed_at.is.null,email_delivery_claimed_at.lt.${staleClaimCutoff}`);
        }

        return await query;
      };

      let { data: vouchers, error: voucherError } = await loadDueVouchers(true);
      if (voucherError && isMissingEmailClaimColumn(voucherError)) {
        console.warn("email_delivery_claimed_at is not available yet; loading due voucher emails without claim filter.");
        const fallback = await loadDueVouchers(false);
        vouchers = fallback.data;
        voucherError = fallback.error;
      }

      if (voucherError) return json({ error: voucherError.message }, 500);

      const results = [];
      for (const voucher of vouchers || []) {
        const result = await sendVoucherEmail({ adminClient, voucher });
        results.push({ voucherId: voucher.id, code: voucher.code, ...result });
      }

      return json({
        processed: results.length,
        sent: results.filter((result: any) => result.sent).length,
        failed: results.filter((result: any) => !result.sent && !result.skipped).length,
        results,
      });
    }

    const internalSend = hasValidInternalSecret(req);
    if (!internalSend) {
      const staffAuth = await authenticateStaff({ req, supabaseUrl, anonKey, adminClient });
      if (!staffAuth.ok) return json({ error: staffAuth.error }, staffAuth.status);
    }

    const { voucherId, force = false } = body;
    if (!voucherId || typeof voucherId !== "string") return json({ error: "voucherId is required" }, 400);

    const { data: voucher, error: voucherError } = await adminClient
      .from("trial_flight_vouchers")
      .select("*, trial_flight_voucher_products(*)")
      .eq("id", voucherId)
      .maybeSingle();

    if (voucherError) return json({ error: voucherError.message }, 500);
    if (!voucher) return json({ error: "Voucher not found" }, 404);
    if (voucherExpired(voucher)) return json({ error: "This voucher has expired." }, 410);
    if (!["issued", "redeemed", "booked"].includes(String(voucher.status || ""))) {
      return json({ error: "Voucher email can only be sent after the voucher is issued." }, 409);
    }

    if (internalSend && voucher.delivered_at) return json({ sent: false, alreadyDelivered: true });
    const deliveryAt = voucher.recipient_delivery_at ? new Date(voucher.recipient_delivery_at) : null;
    if (!force && voucher.send_to_recipient && deliveryAt && deliveryAt.getTime() > Date.now()) {
      return json({ sent: false, scheduled: true, deliveryAt: deliveryAt.toISOString() });
    }

    const result = await sendVoucherEmail({ adminClient, voucher });
    if (internalSend && result.skipped) return json({ sent: false, skipped: true });
    if (!result.sent) return json({ error: result.error || "Email could not be sent" }, 500);

    return json(result);
  } catch (error) {
    console.error("send-trial-voucher-email error:", error);
    return json({ error: error instanceof Error ? error.message : "Unexpected error" }, 500);
  }
});
