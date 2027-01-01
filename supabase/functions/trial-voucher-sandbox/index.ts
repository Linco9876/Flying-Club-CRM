import { createClient } from "npm:@supabase/supabase-js@2";
import { verifyStripeSignature } from "../_shared/stripeWebhookSignature.ts";
import { sendTrialMail } from "../_shared/sendTrialMail.ts";
import { voucherMail } from "../_shared/trialVoucherMail.ts";

const table = "trial_voucher_delivery_tests";
const ignored = () => new Response(null, { status: 204 });
const unavailable = () =>
  new Response("Test delivery unavailable", { status: 503 });

export async function handle(req: Request) {
  // Stripe redirects only show a notice. A redirect is never evidence of payment.
  if (req.method === "GET") {
    const end = new URL(req.url).searchParams.get("return");
    if (end === "complete" || end === "cancelled") {
      return new Response(
        "Bendigo Flying Club · Stripe test mode\n\n" +
          (end === "complete"
            ? "You’ve returned from test checkout. Only a verified test payment can trigger the sample email."
            : "You’ve left the test checkout.") +
          "\nNo money was charged. No voucher or flight was issued.",
        {
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "no-store",
          },
        },
      );
    }
  }
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }
  const secret = Deno.env.get("VOUCHER_TEST_WEBHOOK_SECRET")?.trim();
  if (!secret?.startsWith("whsec_")) return unavailable();
  const rawBody = await req.text();
  let event;
  try {
    await verifyStripeSignature({
      rawBody,
      signatureHeader: req.headers.get("stripe-signature"),
      secret,
    });
    event = JSON.parse(rawBody);
  } catch {
    return new Response("Invalid event", { status: 400 });
  }
  const session = event?.data?.object;
  const meta = session?.metadata;
  if (
    event?.livemode !== false || event.account || event.context ||
    !["checkout.session.completed", "checkout.session.async_payment_succeeded"]
      .includes(event.type) ||
    !/^evt_[a-zA-Z0-9_]+$/.test(event.id) ||
    session?.object !== "checkout.session" || session.livemode !== false ||
    !/^cs_test_[a-zA-Z0-9]+$/.test(session.id) ||
    session.mode !== "payment" || session.status !== "complete" ||
    session.payment_status !== "paid" ||
    session.currency !== "aud" || !Number.isSafeInteger(session.amount_total) ||
    session.amount_total <= 0 ||
    meta?.bfc_voucher_test !== "1" || meta.stripe_mode !== "test" ||
    meta.voucher_id ||
    !session.client_reference_id || !meta.product_id
  ) return ignored();
  const email = String(
    session.customer_details?.email || session.customer_email || "",
  ).trim().toLowerCase();
  if (!email) return ignored();
  try {
    const db = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    const { data: entry, error } = await db.from(table).select(
      "id,recipient_email,amount_cents,product_id,status,expires_at",
    )
      .eq("checkout_session_id", session.id).maybeSingle();
    if (error) return unavailable();
    if (
      !entry || entry.status !== "pending" ||
      Date.parse(entry.expires_at) <= Date.now() ||
      entry.id !== session.client_reference_id ||
      entry.amount_cents !== session.amount_total ||
      entry.product_id !== meta.product_id || entry.recipient_email !== email
    ) return ignored();

    const { data: product, error: productError } = await db.from(
      "trial_flight_voucher_products",
    )
      .select(
        "name,duration_minutes,email_subject,email_body,description,price",
      ).eq("id", entry.product_id).maybeSingle();
    if (
      productError || !product ||
      Math.round(Number(product.price) * 100) !== entry.amount_cents ||
      !Deno.env.get("BREVO_API_KEY")
    ) return unavailable();
    const content = voucherMail({ code: "SAMPLE" }, product, "", "", true);
    const claimed = new Date().toISOString();
    // A distinct delayed-payment event or a concurrent Stripe retry must never
    // cause a second message, even if Brevo's response is lost.
    const claim = await db.from(table).update({
      status: "sending",
      claimed_at: claimed,
      stripe_event_id: event.id,
    })
      .eq("id", entry.id).eq("checkout_session_id", session.id).eq(
        "recipient_email",
        entry.recipient_email,
      )
      .eq("amount_cents", entry.amount_cents).eq("product_id", entry.product_id)
      .eq("status", "pending").gt("expires_at", claimed).select("id")
      .maybeSingle();
    if (claim.error) return unavailable();
    if (!claim.data) return ignored();
    const result = await sendTrialMail({
      to: entry.recipient_email,
      subject: product.email_subject || "Trial flight voucher",
      test: true,
      deliveryKey: entry.id,
      content,
    });
    // 'accepted' means Brevo accepted the request. Inbox receipt is separate.
    const saved = await db.from(table).update(
      result.sent
        ? {
          status: "accepted",
          brevo_message_id: result.messageId,
          accepted_at: new Date().toISOString(),
        }
        : { status: "review", failure: result.error },
    ).eq("id", entry.id).eq("status", "sending").select("id").single();
    if (saved.error) return unavailable();
    return Response.json({ accepted: result.sent });
  } catch {
    return unavailable();
  }
}
Deno.serve(handle);
