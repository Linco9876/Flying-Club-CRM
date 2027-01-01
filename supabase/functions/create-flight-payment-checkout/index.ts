import { buildFlightPaymentEmail } from "../_shared/paymentLinkMail.ts";
import { FLIGHT_INVOICE_CUTOVER } from "../_shared/manualFlightInvoiceQuote.ts";
import { reusableFlightCheckout } from "../_shared/stripeCheckoutSafety.ts";
import { assertNoPaymentReconciliationHold } from "../_shared/paymentReconciliation.ts";
import { assertBillingActionsEnabled } from '../_shared/billingActions.ts';
import { splitPaymentLimit } from '../_shared/flightChargeSplit.ts';
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { getConnectedStripeAccountId, stripeHeaders, stripeIdempotencyKey } from "../_shared/stripeConnectAccount.ts";
import { addStripeModeMetadata, getActiveStripeMode, stripeModeColumns, testModeSubject } from "../_shared/stripeMode.ts";
import { brandPortalEmailHtml } from "../_shared/emailBranding.ts";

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

const cleanText = (value: unknown) => String(value || "").trim();
const siteOrigin = () => (Deno.env.get("PUBLIC_SITE_URL") || "https://portal.bendigoflyingclub.com.au").replace(/\/$/, "");
const isDevelopmentOrigin = (origin: string) =>
  /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(origin) ||
  /^https?:\/\/192\.168\.\d{1,3}\.\d{1,3}(?::\d+)?$/i.test(origin);
const isAllowedReturnOrigin = (origin: string) => origin === siteOrigin() || isDevelopmentOrigin(origin);

const safeReturnUrl = (value: unknown, fallbackPath: string) => {
  const fallback = `${siteOrigin()}${fallbackPath}`;
  const raw = cleanText(value);
  if (!raw) return fallback;

  try {
    const url = new URL(raw, siteOrigin());
    if (!isAllowedReturnOrigin(url.origin)) return fallback;
    return url.toString();
  } catch {
    return fallback;
  }
};

const dollarsToCents = (value: unknown) => {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return null;
  return Math.round(amount * 100);
};
const centsToDollars = (value: number) => Math.round((value / 100 + Number.EPSILON) * 100) / 100;

const firstJoinRow = (value: unknown) => Array.isArray(value) ? value[0] : value;

const hasStaffRole = async (adminClient: any, userId: string) => {
  const { data, error } = await adminClient
    .from("user_roles")
    .select("role")
    .eq("user_id", userId)
    .in("role", ["admin", "instructor", "senior_instructor"]);
  if (error) throw error;
  return (data || []).length > 0;
};

const sendEmail = async ({
  to,
  toName,
  subject,
  html, text,
}: {
  to: string;
  toName?: string;
  subject: string;
  html: string;
  text: string;
}) => {
  const apiKey = Deno.env.get("BREVO_API_KEY");
  if (!apiKey) return { sent: false, error: "BREVO_API_KEY is not configured" };

  const senderEmail = Deno.env.get("BREVO_SENDER_EMAIL") || "no-reply@bendigoflyingclub.com.au";
  const senderName = Deno.env.get("BREVO_SENDER_NAME") || "Bendigo Flying Club";

  const response = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      "accept": "application/json",
      "api-key": apiKey,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      sender: { email: senderEmail, name: senderName },
      to: [{ email: to, name: toName || to }],
      subject,
      htmlContent: await brandPortalEmailHtml(html),
      textContent: text,
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    return { sent: false, error: body || `Brevo email failed with ${response.status}` };
  }

  return { sent: true, error: null };
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    await assertBillingActionsEnabled(adminClient);
    const stripeMode = await getActiveStripeMode(adminClient);
    const stripeSecretKey = stripeMode.secretKey;

    const authHeader = req.headers.get("Authorization") || "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!token) return json({ error: "Authentication is required." }, 401);

    const { data: authData, error: authError } = await adminClient.auth.getUser(token);
    if (authError || !authData?.user?.id) return json({ error: "Invalid session." }, 401);
    if (!(await hasStaffRole(adminClient, authData.user.id))) {
      return json({ error: "Only staff can create flight payment links." }, 403);
    }

    const connectedAccountId = await getConnectedStripeAccountId(adminClient);
    if (!connectedAccountId) {
      return json({ error: "Connect this club's Stripe account in Settings > Integrations first." }, 503);
    }

    const { data: stripeMethod, error: methodError } = await adminClient
      .from("payment_methods")
      .select("id,name,active,system_key")
      .eq("system_key", "stripe_card")
      .maybeSingle();
    if (methodError) throw methodError;
    if (!stripeMethod?.active) {
      return json({ error: "Activate Stripe Card Payment in Billing & Rates before taking flight payments." }, 409);
    }

    const body = await req.json();
    const flightLogId = cleanText(body.flightLogId);
    const requestedAmountCents = dollarsToCents(body.amount);
    const sendPaymentEmail = body.sendEmail === true;
    const successUrl = safeReturnUrl(body.successUrl, "/billing?stripe_flight=success");
    const cancelUrl = safeReturnUrl(body.cancelUrl, "/billing?stripe_flight=cancelled");

    if (!flightLogId) return json({ error: "Flight log ID is required." }, 400);

    const { data: flightLog, error: flightError } = await adminClient
      .from("flight_logs")
      .select(`
        id,
        booking_id,
        student_id,
        instructor_id,
        start_time,
        flight_duration,
        private_aircraft_registration,
        private_aircraft_type,
        calculated_cost,
        has_shared_charge,
        charge_split_status,
        xero_invoice_id,
        payment_status,
        payment_type,
        stripe_checkout_session_id,
        booking:booking_id(
          is_guest_booking,
          guest_name,
          guest_email,
          guest_phone
        ),
        aircraft!flight_logs_aircraft_id_fkey(registration),
        users!flight_logs_student_id_fkey(name, email),
        flight_types(name)
      `)
      .eq("id", flightLogId)
      .maybeSingle();
    if (flightError) throw flightError;
    if (!flightLog) return json({ error: "Flight log not found." }, 404);
    if (flightLog.has_shared_charge || flightLog.xero_invoice_id) {
      return json({ error: "Use the Xero invoice to collect payment for this flight." }, 409);
    }
    if (Date.parse(flightLog.start_time) >= Date.parse(FLIGHT_INVOICE_CUTOVER) && flightLog.charge_split_status !== "approved") {
      return json({ error: "Approve the flight invoice before requesting payment." }, 409);
    }
    await assertNoPaymentReconciliationHold(adminClient, { flightId: flightLog.id });
    if (flightLog.payment_status === "paid") return json({ error: "This flight is already marked as paid." }, 409);

    const fullAmountCents = dollarsToCents(flightLog.calculated_cost);
    if (!fullAmountCents || fullAmountCents <= 0) {
      return json({ error: "This flight does not have a charge to collect." }, 409);
    }

    const { data: paymentRows, error: paymentsError } = await adminClient
      .from("account_transactions")
      .select("amount")
      .eq("flight_log_id", flightLog.id)
      .eq("type", "flight_charge")
      .eq("verified_status", "verified");
    if (paymentsError) throw paymentsError;

    const paidCents = (paymentRows || []).reduce((total: number, tx: any) => {
      const cents = dollarsToCents(tx.amount);
      return total + (cents || 0);
    }, 0);
    const remainingCents = Math.max(0, fullAmountCents - paidCents);
    if (remainingCents <= 0) return json({ error: "This flight is already fully paid." }, 409);

    const splitLimit = await splitPaymentLimit(adminClient, flightLog.id, stripeMethod.id);
    const methodRemainingCents = splitLimit === null ? remainingCents : Math.min(remainingCents, splitLimit);
    if (splitLimit !== null && requestedAmountCents && requestedAmountCents !== methodRemainingCents) return json({ error: 'Collect the full approved Stripe allocation in one payment link.' }, 409);
    if (flightLog.stripe_checkout_session_id) {
      const existingResponse = await fetch(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(flightLog.stripe_checkout_session_id)}`, { headers: stripeHeaders(stripeSecretKey, connectedAccountId) });
      const existing = await existingResponse.json();
      if (!existingResponse.ok) throw new Error('Could not verify the existing payment link. Retry before creating another.');
      const reusable = reusableFlightCheckout(existing, { flightId: flightLog.id, mode: stripeMode.mode, maximumCents: methodRemainingCents });
      if (reusable) return json(reusable);
    }
    const amountCents = requestedAmountCents && requestedAmountCents > 0
      ? Math.min(requestedAmountCents, methodRemainingCents)
      : methodRemainingCents;
    if (amountCents <= 0) return json({ error: "Enter an amount greater than $0." }, 400);

    const student = firstJoinRow(flightLog.users) as { name?: unknown; email?: unknown } | undefined;
    const booking = firstJoinRow((flightLog as any).booking) as {
      is_guest_booking?: unknown;
      guest_name?: unknown;
      guest_email?: unknown;
    } | undefined;
    const aircraft = firstJoinRow(flightLog.aircraft) as { registration?: unknown } | undefined;
    const flightType = firstJoinRow(flightLog.flight_types) as { name?: unknown } | undefined;
    const isGuestBooking = Boolean(booking?.is_guest_booking);
    const studentName = cleanText(isGuestBooking ? booking?.guest_name : student?.name) || "Member";
    const studentEmail = cleanText(isGuestBooking ? booking?.guest_email : student?.email);
    const aircraftRegistration = cleanText(flightLog.private_aircraft_registration) || cleanText(aircraft?.registration) || "aircraft";
    const flightTypeName = cleanText(flightType?.name) || "Flight";
    const flightDate = flightLog.start_time ? new Date(flightLog.start_time).toLocaleDateString("en-AU") : "flight";

    const form = new URLSearchParams();
    form.set("mode", "payment");
    form.set("line_items[0][price_data][currency]", "aud");
    form.set("line_items[0][price_data][unit_amount]", String(amountCents));
    form.set("line_items[0][price_data][product_data][name]", `${flightTypeName} - ${aircraftRegistration}`);
    form.set("line_items[0][price_data][product_data][description]", `${studentName} flight charge, ${flightDate}`);
    form.set("line_items[0][quantity]", "1");
    form.set("success_url", `${successUrl}${successUrl.includes("?") ? "&" : "?"}session_id={CHECKOUT_SESSION_ID}`);
    form.set("cancel_url", cancelUrl);
    form.set("client_reference_id", flightLog.id);
    form.set("metadata[crm_payment_type]", "flight_log");
    addStripeModeMetadata(form, stripeMode.mode);
    form.set("metadata[flight_log_id]", flightLog.id);
    form.set("payment_intent_data[metadata][flight_log_id]", flightLog.id);
    form.set("metadata[student_id]", flightLog.student_id || "");
    form.set("metadata[booking_id]", flightLog.booking_id || "");
    form.set("metadata[payment_method_id]", stripeMethod.id);
    form.set("metadata[split_payment_amount]", centsToDollars(amountCents).toFixed(2));
    form.set("metadata[split_payment_remaining_before]", centsToDollars(remainingCents).toFixed(2));
    if (studentEmail) form.set("customer_email", studentEmail);

    const stripeResponse = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: stripeHeaders(stripeSecretKey, connectedAccountId, {
        "Content-Type": "application/x-www-form-urlencoded",
        "Idempotency-Key": stripeIdempotencyKey(
          "flight-checkout",
          flightLog.id,
          flightLog.student_id,
          amountCents,
          `${remainingCents}-${flightLog.stripe_checkout_session_id || 'first'}`,
        ),
      }),
      body: form,
    });

    const session = await stripeResponse.json();
    if (!stripeResponse.ok) {
      return json({ error: session?.error?.message || "Stripe checkout could not be created." }, 502);
    }

    const { error: updateError } = await adminClient
      .from("flight_logs")
      .update({
        payment_status: "pending",
        payment_type: stripeMethod.name,
        stripe_checkout_session_id: session.id,
        stripe_payment_status: session.payment_status || "unpaid",
        stripe_checkout_created_at: new Date().toISOString(),
        ...stripeModeColumns(stripeMode.mode),
      })
      .eq("id", flightLog.id);
    if (updateError) throw updateError;

    let emailSent = false;
    let emailError: string | null = null;
    if (sendPaymentEmail && studentEmail) {
      const emailResult = await sendEmail({
        to: studentEmail,
        toName: studentName,
        subject: testModeSubject(stripeMode.mode, `Flight payment link - ${flightTypeName} ${aircraftRegistration}`.trim()),
        ...buildFlightPaymentEmail({
          memberName: studentName,
          aircraftRegistration,
          flightTypeName,
          flightDate,
          amount: centsToDollars(amountCents),
          checkoutUrl: session.url,
        }),
      });
      emailSent = emailResult.sent;
      emailError = emailResult.error;
    } else if (sendPaymentEmail && !studentEmail) {
      emailError = "No email address is stored for this booking.";
    }

    return json({
      checkoutUrl: session.url,
      sessionId: session.id,
      flightLogId: flightLog.id,
      emailSent,
      emailError,
      emailTo: studentEmail || null,
    });
  } catch (error) {
    console.error("create-flight-payment-checkout error:", error);
    const status = Number((error as { status?: number })?.status);
    return json({ error: error instanceof Error ? error.message : "Unexpected error" }, [400, 401, 403, 409, 503].includes(status) ? status : 500);
  }
});
