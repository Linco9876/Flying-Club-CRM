// Run with deno run --node-modules-dir=false tests/stripe-direct-handlers.ts. No network or environment permissions.
import { assert, assertEquals } from "jsr:@std/assert@1";
const env: Record<string, string> = {
  SUPABASE_URL: "https://club.invalid",
  INTEGRATION_WORKER_SECRET: "worker_fixture",
  SUPABASE_SERVICE_ROLE_KEY: "fake",
  SUPABASE_ANON_KEY: "fake",
  STRIPE_LIVE_DIRECT_KEY: "rk_live_fixture",
  STRIPE_LIVE_DIRECT_WEBHOOK_SECRET: "whsec_fixture",
  TRIAL_VOUCHER_INTERNAL_SECRET: "fixture",
  BREVO_API_KEY: "demo",
};
Deno.env.get = (k: string) => env[k];
let handler: any;
(Deno as any).serve = (callback: any) => {
  handler = callback;
};
const account = {
  object: "account",
  id: "acct_demo",
  business_profile: { name: "Example" },
  default_currency: "aud",
  country: "AU",
  charges_enabled: true,
  payouts_enabled: true,
  capabilities: { card_payments: "active" },
};
let webhookStatus = "disabled";
let eventVisible = false;
let accountReads = 0;
let expectedEndpoint = "we_club";
let role = "admin";
const db: any = {
  id: true,
  stripe_mode: "live",
  livemode: false,
  stripe_user_id: null,
  voucher_checkout_enabled: null,
};
let writes = 0, externalWrite = false;
let event: any;
let processed = false, issued = 0, deliveries = 0;
globalThis.fetch = async (input: any, init: any) => {
  const request = new Request(input, init);
  const target = new URL(request.url);
  const path = target.pathname;
  if (target.hostname === "api.stripe.com") {
    if (request.method !== "GET") externalWrite = true;
    if (path === "/v1/account") {
      accountReads++;
      return Response.json({
        error: {
          type: "invalid_request_error",
          message:
            "The provided key does not have the required permissions for this endpoint.",
        },
      }, { status: 403 });
    }
    if (path === "/v1/webhook_endpoints/we_wrong") {
      return Response.json({ error: { message: "Not found" } }, {
        status: 404,
      });
    }
    if (path === "/v1/webhook_endpoints/we_club") {
      return Response.json({
        id: "we_club",
        livemode: true,
        application: null,
        url: env.SUPABASE_URL + "/functions/v1/trial-voucher-stripe-webhook",
        status: webhookStatus,
      });
    }
    if (path === "/v1/webhook_endpoints") {
      return Response.json({
        data: [{
          id: "we_club",
          url: env.SUPABASE_URL + "/functions/v1/trial-voucher-stripe-webhook",
          livemode: true,
          enabled_events: ["*"],
          status: webhookStatus,
        }],
      });
    }
    if (path === "/v1/events") {
      if (!target.searchParams.has("type") || !eventVisible) {
        return Response.json({ data: [] });
      }
      assertEquals(target.searchParams.get("type"), "account.updated");
      return Response.json({
        data: [{
          id: "evt_update",
          object: "event",
          type: "account.updated",
          // The Stripe restricted key may receive an event without context.
          created: Math.floor(Date.now() / 1000),
          livemode: true,
          data: { object: account },
        }],
      });
    }
    if (path === "/v1/events/evt_demo") return Response.json(event);
  } else if (target.hostname === "club.invalid") {
    if (path === "/auth/v1/user") {
      return Response.json({
        id: "admin",
        app_metadata: {},
        user_metadata: {},
        identities: [],
      });
    }
    if (path === "/rest/v1/user_roles" || path === "/rest/v1/users") {
      return Response.json([{ role }]);
    }
    if (path === "/rest/v1/rpc/direct_stripe_identity") {
      assertEquals(request.headers.get("Authorization"), "Bearer fake");
      return Response.json({
        name: "Example",
        accountId: account.id,
        endpointId: expectedEndpoint,
        country: "AU",
        currency: "aud",
        url: env.SUPABASE_URL + "/functions/v1/trial-voucher-stripe-webhook",
      });
    }
    if (path === "/rest/v1/stripe_connect_settings") {
      if (request.method === "PATCH") {
        const data = await request.json();
        if (data.scope === "direct") {
          assertEquals(target.searchParams.get("stripe_user_id"), "is.null");
        }
        Object.assign(db, data);
        writes++;
      }
      return Response.json([db]);
    }
    if (path === "/rest/v1/trial_flight_voucher_products") {
      return Response.json([{
        is_active: true,
        name: "Test",
        duration_minutes: 40,
        price: 250,
      }]);
    }
    if (path === "/rest/v1/trial_flight_voucher_stripe_events") {
      if (request.method === "POST" && processed) {
        return Response.json({ code: "23505", message: "Duplicate" }, {
          status: 409,
        });
      }
      if (request.method === "GET") {
        return Response.json([{ processed_at: "2026-01-01" }]);
      }
      if (request.method === "PATCH") {
        processed = Boolean((await request.json()).processed_at);
      }
      return new Response(null, { status: 204 });
    }
    if (
      path === "/rest/v1/trial_flight_vouchers" && request.method === "PATCH"
    ) {
      const data = await request.json();
      assertEquals(data.payment_status, "paid");
      assertEquals(data.stripe_payment_intent_id, "pi_fixture");
      issued++;
      return Response.json({ id: "v" });
    }
    if (path === "/functions/v1/send-trial-voucher-email") {
      deliveries++;
      return Response.json({ simulated: true });
    }
    if (path === "/rest/v1/trial_flight_vouchers" && request.method === "GET") {
      return Response.json([{
        id: "v",
        payment_amount: 250,
        payment_status: "pending",
        status: "draft",
        product_id: "p",
        payment_source: "stripe",
        stripe_mode: "live",
        stripe_checkout_session_id: "cs_demo",
      }]);
    }
  }
  console.error("Unexpected request", request.method, path);
  throw new Error("Unexpected URL");
};
await import("../supabase/functions/stripe-connect/index.ts");
const call = async (body: any, aal = "aal2") => {
  const res = await handler(
    new Request(env.SUPABASE_URL + "/functions/v1/stripe-connect", {
      method: "POST",
      headers: {
        Authorization: "Bearer x." + btoa(JSON.stringify({ aal })) + ".x",
      },
      body: JSON.stringify(body),
    }),
  );
  const data = await res.json();
  assert(
    !JSON.stringify(data).includes("rk_live_") &&
      !JSON.stringify(data).includes("whsec_"),
  );
  console.log(
    body.action,
    res.status,
    data.error || data.connected || data.account?.name || "ok",
  );
  return res.status;
};
const inspect = { action: "check-direct" };
const confirm = {
  action: "connect-direct",
  expectedAccountId: account.id,
  confirm: true,
};
const worker = async (action: string, secret = "worker_fixture") => {
  const response = await handler(
    new Request(env.SUPABASE_URL + "/functions/v1/stripe-connect", {
      method: "POST",
      headers: { "X-Integration-Worker-Secret": secret },
      body: JSON.stringify({
        action,
        expectedAccountId: account.id,
        confirm: true,
      }),
    }),
  );
  const data = await response.json();
  assert(!JSON.stringify(data).includes(account.id));
  assert(!JSON.stringify(data).includes("we_club"));
  return { status: response.status, data };
};
const diagnostic = "verify-direct-setup";
assertEquals((await worker(diagnostic, "wrong")).status, 403);
assertEquals((await worker("connect-direct")).status, 401);
assertEquals((await worker(diagnostic)).status, 409);
role = "student";
assertEquals(await call(inspect), 403);
role = "admin";
assertEquals(await call(inspect, "aal1"), 403);
assertEquals(await call(inspect), 409);
webhookStatus = "enabled";
assertEquals(await call(inspect), 200);
assertEquals(accountReads, 0);
assertEquals(await worker(diagnostic), {
  status: 200,
  data: { verified: true, linked: false, paymentReadiness: false },
});
assertEquals(writes, 0);
expectedEndpoint = "we_wrong";
assertEquals(await call(confirm), 409);
expectedEndpoint = "we_club";
assertEquals(await call({ ...confirm, expectedAccountId: "acct_other" }), 409);
assertEquals(await call({ ...confirm, confirm: false }), 409);
assertEquals(writes, 0);
assertEquals(await call(confirm), 200);
assertEquals(db.stripe_user_id, account.id);
assertEquals(db.direct_webhook_endpoint_id, "we_club");
assertEquals(db.voucher_checkout_enabled, false);
assertEquals(await call(confirm), 409);
assertEquals(await call({ action: "set-mode", mode: "test" }), 409);
assertEquals(writes, 1);
eventVisible = true;
assertEquals(await worker(diagnostic), {
  status: 200,
  data: { verified: true, linked: true, paymentReadiness: true },
});
assertEquals(writes, 1);
assertEquals(
  await call({
    action: "set-voucher-checkout",
    expectedMode: "live",
    expectedAccountId: account.id,
    enabled: true,
  }),
  200,
);
assertEquals(db.voucher_checkout_enabled, true);
account.charges_enabled = false;
assertEquals(
  await call({ action: "set-voucher-checkout", enabled: false }),
  200,
);
assertEquals(db.voucher_checkout_enabled, false);
account.charges_enabled = true;
await import("../supabase/functions/trial-voucher-stripe-webhook/index.ts");
async function webhook(session: any, valid = true) {
  event = {
    id: "evt_demo",
    context: account.id,
    livemode: true,
    type: "checkout.session.completed",
    data: { object: session },
  };
  const raw = JSON.stringify(event);
  const enc = new TextEncoder(), t = Math.floor(Date.now() / 1000);
  const k = await crypto.subtle.importKey(
    "raw",
    enc.encode(valid ? "whsec_fixture" : "whsec_wrong"),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = Array.from(
    new Uint8Array(
      await crypto.subtle.sign("HMAC", k, enc.encode(t + "." + raw)),
    ),
  ).map((x) => x.toString(16).padStart(2, "0")).join("");
  const response = await handler(
    new Request(
      "https://club.invalid/functions/v1/trial-voucher-stripe-webhook",
      {
        method: "POST",
        body: raw,
        headers: { "stripe-signature": "t=" + t + ",v1=" + sig },
      },
    ),
  );
  const data = await response.json();
  console.log("webhook", response.status, data);
  return response.status;
}
assertEquals(
  await webhook({ id: "cs_other", metadata: { stallholder: true } }),
  200,
);
assertEquals(
  await webhook({
    id: "cs_demo",
    metadata: { voucher_id: "v", product_id: "p" },
    livemode: true,
    mode: "payment",
    currency: "aud",
    client_reference_id: "v",
    amount_total: 20000,
  }),
  409,
);
assertEquals(await webhook({ id: "cs_demo" }, false), 400);
const paid = {
  id: "cs_demo",
  metadata: { voucher_id: "v", product_id: "p" },
  livemode: true,
  mode: "payment",
  currency: "aud",
  client_reference_id: "v",
  amount_total: 25000,
  payment_status: "paid",
  payment_intent: "pi_fixture",
};
assertEquals(await webhook(paid), 200);
assertEquals(await webhook(paid), 200);
assertEquals(issued, 1);
assertEquals(deliveries, 1);
assert(processed);
assert(!externalWrite);
assertEquals(writes, 3);
