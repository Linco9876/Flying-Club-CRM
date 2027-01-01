// Runs the real webhook handler without network access or real provider keys.
import { Buffer } from "node:buffer";
import assert from "node:assert/strict";
const env = {
  SUPABASE_URL: "https://test.invalid",
  SUPABASE_SERVICE_ROLE_KEY: "fixture",
  VOUCHER_TEST_WEBHOOK_SECRET: "whsec_fixture",
  BREVO_API_KEY: "test",
};
Deno.env.get = (name) => env[name];
let handler;
Deno.serve = (callback) => {
  handler = callback;
};
await import("../supabase/functions/trial-voucher-sandbox/index.ts");
const entry = {
  id: crypto.randomUUID(),
  checkout_session_id: "cs_test_42",
  recipient_email: "test@example.invalid",
  product_id: crypto.randomUUID(),
  amount_cents: 25000,
  expires_at: new Date(Date.now() + 3600000).toISOString(),
  status: "pending",
};
const session = {
  id: entry.checkout_session_id,
  object: "checkout.session",
  mode: "payment",
  status: "complete",
  client_reference_id: entry.id,
  livemode: false,
  customer_details: { email: entry.recipient_email },
  currency: "aud",
  payment_status: "paid",
  amount_total: 25000,
  metadata: {
    bfc_voucher_test: "1",
    stripe_mode: "test",
    product_id: entry.product_id,
  },
};
const event = {
  id: "evt_checkout",
  type: "checkout.session.completed",
  livemode: false,
  data: { object: session },
};
const messages = [], requests = [];
let fail = false;
globalThis.fetch = async (url, init) => {
  const req = new Request(url, init),
    { pathname, hostname, searchParams } = new URL(req.url);
  requests.push([hostname, req.method, pathname]);
  if (
    hostname === "api.brevo.com" && pathname === "/v3/smtp/email" &&
    req.method === "POST"
  ) {
    messages.push(await req.json());
    if (fail) throw new Error("Response lost");
    return Response.json({ messageId: "mail-1" }, { status: 201 });
  }
  if (hostname !== "test.invalid") throw new Error("Unexpected host");
  if (pathname === "/rest/v1/organisation_settings") return Response.json([]);
  const item = (data) =>
    Response.json(
      req.headers.get("accept")?.includes("vnd.pgrst")
        ? data
        : data
        ? [data]
        : [],
    );
  if (
    pathname === "/rest/v1/trial_flight_voucher_products" &&
    req.method === "GET"
  ) {
    return item({
      name: "Tecnam",
      duration_minutes: 40,
      price: 250,
      email_subject: "Your flight",
    });
  }
  if (pathname === "/rest/v1/trial_voucher_delivery_tests") {
    const patch = req.method === "PATCH" ? await req.json() : null;
    for (const [key, v] of searchParams) {
      if (v.startsWith("eq.") && String(entry[key]) !== v.slice(3)) {
        return item(null);
      }
      if (v.startsWith("gt.") && entry[key] <= v.slice(3)) return item(null);
    }
    if (patch) Object.assign(entry, patch);
    return item(entry);
  }
  throw new Error("Unexpected operation");
};
const enc = new TextEncoder();
const key = await crypto.subtle.importKey(
  "raw",
  enc.encode(env.VOUCHER_TEST_WEBHOOK_SECRET),
  { name: "HMAC", hash: "SHA-256" },
  false,
  ["sign"],
);
async function send(data = event, age = 0, tamper = false) {
  const t = Math.floor(Date.now() / 1000) - age, body = JSON.stringify(data);
  const signature = Buffer.from(
    await crypto.subtle.sign("HMAC", key, enc.encode(t + "." + body)),
  ).toString("hex");
  return handler(
    new Request("https://test.invalid", {
      method: "POST",
      body: tamper ? body + " " : body,
      headers: { "Stripe-Signature": "t=" + t + ",v1=" + signature },
    }),
  );
}
assert.equal((await send(event, 0, true)).status, 400);
assert.equal((await send(event, 600)).status, 400);
assert.equal(requests.length, 0);
for (
  const change of [{ livemode: true }, { account: "acct_connected" }, {
    type: "checkout.session.expired",
  }]
) {
  assert.equal((await send({ ...event, ...change })).status, 204);
}
for (
  const change of [
    { livemode: true },
    { id: "cs_live_42" },
    { id: "cs_test_22" },
    { payment_status: "unpaid" },
    { amount_total: 24999 },
    { currency: "usd" },
    { metadata: {} },
    { metadata: { ...session.metadata, voucher_id: "real" } },
    { client_reference_id: crypto.randomUUID() },
    { customer_details: { email: "wrong@example.invalid" } },
  ]
) {
  assert.equal(
    (await send({ ...event, data: { object: { ...session, ...change } } }))
      .status,
    204,
  );
}
assert.equal(messages.length, 0);
const late = {
  ...event,
  id: "evt_delayed",
  type: "checkout.session.async_payment_succeeded",
};
const pair = await Promise.all([send(), send(late)]);
assert.deepEqual(pair.map((x) => x.status).sort(), [200, 204]);
assert.equal((await send()).status, 204);
assert.equal(messages.length, 1);
assert.equal(entry.status, "accepted");
assert.equal(entry.brevo_message_id, "mail-1");
const m = messages[0];
assert.equal(m.to.length, 1);
assert.equal(m.to[0].email, entry.recipient_email);
assert.equal(m.headers.idempotencyKey, entry.id);
assert.equal(m.subject, "[TEST] Your flight");
assert.match(m.htmlContent, /data-bfc-email-logo/);
assert.match(m.textContent, /75 minutes/);
for (const v of [m.htmlContent, m.textContent]) {
  assert.match(v, /TEST ONLY/);
  assert.doesNotMatch(v, /voucherCode|checkout\.stripe|BFC-/);
}
entry.status = "pending";
fail = true;
assert.equal((await send(late)).status, 200);
assert.equal(entry.status, "review");
assert.equal((await send()).status, 204);
assert.equal(messages.length, 2);
assert.ok(
  requests.every(([, method, path]) =>
    method === "GET" ||
    (method === "PATCH" && path === "/rest/v1/trial_voucher_delivery_tests") ||
    (method === "POST" && path === "/v3/smtp/email")
  ),
);
console.log(
  "Passed signed test payment, recipient, amount, duplicate, delayed and ambiguous-delivery safeguards.",
);
