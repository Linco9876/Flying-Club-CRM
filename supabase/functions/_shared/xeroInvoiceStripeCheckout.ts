import { getConnectedStripeAccountId, stripeHeaders, stripeIdempotencyKey } from './stripeConnectAccount.ts';
import { addStripeModeMetadata, getActiveStripeMode, getStripeSecretStatus, stripeModeColumns } from './stripeMode.ts';

type SupabaseAdminClient = any;
const clean = (value: unknown) => String(value || '').trim();
const dollarsToCents = (value: unknown) => {
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.round(amount * 100) : null;
};

export async function prepareStripeInvoiceCheckout(adminClient: SupabaseAdminClient, requireLive = false) {
  const stripeMode = await getActiveStripeMode(adminClient);
  if (requireLive && (stripeMode.mode !== 'live' || !getStripeSecretStatus().live.webhookSecret)) {
    throw new Error('Connect live Stripe and its webhook before sending a payment link.');
  }

  const connectedAccountId = await getConnectedStripeAccountId(adminClient);
  if (!connectedAccountId) throw new Error("Stripe is not connected for this club.");

  const { data: stripeMethod, error: methodError } = await adminClient
    .from("payment_methods")
    .select("id,name,active,system_key")
    .eq("system_key", "stripe_card")
    .maybeSingle();
  if (methodError) throw methodError;
  if (!stripeMethod?.active) {
    throw new Error("Activate Stripe Card Payment in Billing & Rates before taking invoice payments.");
  }

  return { stripeMode, connectedAccountId, stripeMethod };
}

export const createInvoicePaymentCheckout = async ({
  adminClient,
  member,
  invoice,
  amount,
  successUrl,
  cancelUrl,
  requireLive = false,
  configuration,
}: {
  adminClient: SupabaseAdminClient;
  member: any;
  invoice: any;
  amount: number;
  successUrl: string;
  cancelUrl: string;
  requireLive?: boolean;
  configuration?: Awaited<ReturnType<typeof prepareStripeInvoiceCheckout>>;
}) => {
  const { stripeMode, connectedAccountId, stripeMethod } = configuration ?? await prepareStripeInvoiceCheckout(adminClient, requireLive);
  const stripeSecretKey = stripeMode.secretKey;
  const invoiceId = clean(invoice?.InvoiceID);
  const invoiceNumber = clean(invoice?.InvoiceNumber);
  const amountCents = dollarsToCents(amount);
  if (!amountCents || amountCents <= 0) throw new Error("Invoice payment amount must be greater than $0.");

  const { data: paymentRecord, error: recordError } = await adminClient
    .from("xero_invoice_portal_payments")
    .insert({
      user_id: member.id,
      xero_contact_id: clean(member.xero_contact_id),
      xero_invoice_id: invoiceId,
      xero_invoice_number: invoiceNumber || null,
      amount,
      currency: clean(invoice?.CurrencyCode) || "AUD",
      status: "pending",
      ...stripeModeColumns(stripeMode.mode),
    })
    .select("id")
    .single();
  if (recordError) throw recordError;

  const form = new URLSearchParams();
  form.set("mode", "payment");
  form.set("line_items[0][price_data][currency]", (clean(invoice?.CurrencyCode) || "AUD").toLowerCase());
  form.set("line_items[0][price_data][unit_amount]", String(amountCents));
  form.set("line_items[0][price_data][product_data][name]", invoiceNumber ? `Xero invoice ${invoiceNumber}` : "Xero invoice payment");
  form.set("line_items[0][price_data][product_data][description]", `Bendigo Flying Club invoice payment`);
  form.set("line_items[0][quantity]", "1");
  form.set("success_url", `${successUrl}${successUrl.includes("?") ? "&" : "?"}session_id={CHECKOUT_SESSION_ID}`);
  form.set("cancel_url", cancelUrl);
  form.set("client_reference_id", paymentRecord.id);
  if (clean(member.email)) form.set("customer_email", clean(member.email));
  form.set("metadata[crm_payment_type]", "xero_invoice_payment");
  addStripeModeMetadata(form, stripeMode.mode);
  form.set("metadata[payment_record_id]", paymentRecord.id);
  form.set("metadata[user_id]", member.id);
  form.set("metadata[xero_contact_id]", clean(member.xero_contact_id));
  form.set("metadata[xero_invoice_id]", invoiceId);
  form.set("metadata[xero_invoice_number]", invoiceNumber);
  form.set("metadata[payment_method_id]", stripeMethod.id);

  const stripeResponse = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: stripeHeaders(stripeSecretKey, connectedAccountId, {
      "Content-Type": "application/x-www-form-urlencoded",
      "Idempotency-Key": stripeIdempotencyKey("xero-invoice-checkout", paymentRecord.id, invoiceId, amountCents),
    }),
    body: form,
  });

  const session = await stripeResponse.json();
  if (!stripeResponse.ok) {
    await adminClient.from("xero_invoice_portal_payments").update({
      status: "failed",
      error: session?.error?.message || "Stripe checkout could not be created.",
      updated_at: new Date().toISOString(),
    }).eq("id", paymentRecord.id);
    throw new Error(session?.error?.message || "Stripe checkout could not be created.");
  }

  if (!clean(session?.id) || !clean(session?.url)) throw new Error("Stripe did not confirm a payment link.");
  const { error: sessionError } = await adminClient.from("xero_invoice_portal_payments").update({
    stripe_checkout_session_id: session.id,
    updated_at: new Date().toISOString(),
    ...stripeModeColumns(stripeMode.mode),
  }).eq("id", paymentRecord.id);
  if (sessionError) throw sessionError;

  return {
    checkoutUrl: session.url,
    sessionId: session.id,
    paymentRecordId: paymentRecord.id,
  };
};
