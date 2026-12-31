import {
  closeCheckout,
  renewalWebhook,
  stripeAvailable,
  stripeRefresh,
  stripeStart,
} from "./renewalStripe.ts";
import {
  assert,
  assertEquals,
  assertRejects,
  assertThrows,
} from "jsr:@std/assert@1";
import {
  checkDirectAccount,
  directStripeEvents,
  directStripeIdentity,
  inspectDirectStripe,
  matchesVoucherCheckout,
  portalCheckout,
  validVoucherCheckout,
  verifiedDirectEvent,
  voucherPriceFields,
} from "./directStripe.ts";
import {
  addStripeModeMetadata,
  getActiveStripeMode,
  getStripeSecretKeyForMode,
  getStripeWebhookSecretForMode,
} from "./stripeMode.ts";
import {
  assertStripeEventAccount,
  getConnectedStripeAccountId,
  stripeHeaders,
} from "./stripeConnectAccount.ts";
import { deriveFinancialProviderCapabilities } from "./financialCapabilities.ts";
import { isPortalIntent } from "./paymentReconciliation.ts";

const key = "STRIPE_LIVE_DIRECT_KEY";
const hook = "STRIPE_LIVE_DIRECT_WEBHOOK_SECRET";
const fixture = "rk_live_fixture";
const account = {
  id: "acct_club",
  country: "AU",
  default_currency: "aud",
  charges_enabled: true,
  payouts_enabled: true,
  capabilities: { card_payments: "active" },
  business_profile: { name: "Test club" },
};
const url = "https://club.invalid";
const endpoint = {
  id: "we_verified",
  url: url + "/functions/v1/trial-voucher-stripe-webhook",
  livemode: true,
  status: "enabled",
  enabled_events: directStripeEvents,
};
const db = (data: any) => ({
  from: () => ({
    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data }) }) }),
  }),
});
async function withDirect(run: () => Promise<void>) {
  const saved = [
    key,
    hook,
    "STRIPE_LIVE_SECRET_KEY",
    "STRIPE_LIVE_WEBHOOK_SECRET",
    "STRIPE_TEST_SECRET_KEY",
  ].map((name) => [name, Deno.env.get(name)] as const);
  const originalFetch = globalThis.fetch;
  try {
    Deno.env.set(key, fixture);
    Deno.env.set(hook, "whsec_fixture");
    await run();
  } finally {
    globalThis.fetch = originalFetch;
    for (const [name, value] of saved) {
      if (value === undefined) Deno.env.delete(name);
      else Deno.env.set(name, value);
    }
  }
}

Deno.test("club credentials are paired, isolated from test, and never mixed with OAuth credentials", () =>
  withDirect(async () => {
    Deno.env.set("STRIPE_TEST_SECRET_KEY", "sk_test_fixture");
    Deno.env.set("STRIPE_LIVE_SECRET_KEY", "sk_live_fixture");
    Deno.env.set("STRIPE_LIVE_WEBHOOK_SECRET", "whsec_platform");
    assertEquals(getStripeSecretKeyForMode("test"), "sk_test_fixture");
    assertEquals(getStripeSecretKeyForMode("live"), fixture);
    assertEquals(getStripeWebhookSecretForMode("live"), "whsec_fixture");
    Deno.env.delete(hook);
    assertEquals(getStripeWebhookSecretForMode("live"), null);
    await assertRejects(() =>
      getActiveStripeMode(db({ stripe_mode: "live" }), "voucher")
    );
    Deno.env.set(hook, "whsec_fixture");
    for (
      const value of [
        "",
        "rk_test_example",
        "sk_live_example",
        "sk_test_example",
      ]
    ) {
      Deno.env.set(key, value);
      assertThrows(() => getStripeSecretKeyForMode("live"));
    }
    Deno.env.delete(key);
    Deno.env.delete(hook);
    assertEquals(getStripeSecretKeyForMode("live"), "sk_live_fixture");
  }));

Deno.test("direct connection reads Stripe using its restricted key and checks identity before use", () =>
  withDirect(async () => {
    const paths: string[] = [];
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init);
      const target = new URL(request.url);
      assertEquals(target.origin, "https://api.stripe.com");
      assertEquals(request.method, "GET");
      assertEquals(request.headers.get("authorization"), "Bearer " + fixture);
      assert(!request.headers.has("stripe-account"));
      paths.push(target.pathname);
      return Response.json(
        target.pathname === "/v1/account" ? account : {
          data: target.pathname === "/v1/webhook_endpoints" ? [endpoint] : [],
        },
      );
    };
    assertEquals(await inspectDirectStripe(url), {
      id: account.id,
      name: "Test club",
      endpointId: endpoint.id,
      updatedAt: null,
    });
    assertEquals(paths, ["/v1/account", "/v1/webhook_endpoints", "/v1/events"]);
    const linked = {
      stripe_mode: "live",
      scope: "direct",
      livemode: true,
      stripe_user_id: account.id,
    };
    assertEquals(await getConnectedStripeAccountId(db(linked)), account.id);
    await assertRejects(() =>
      getConnectedStripeAccountId(
        db({ ...linked, stripe_user_id: "acct_wrong" }),
      )
    );
    assertEquals(
      await getConnectedStripeAccountId(db({ ...linked, scope: "read_write" })),
      null,
    );
    assertEquals(
      await getConnectedStripeAccountId(db({ ...linked, stripe_mode: "test" })),
      null,
    );
    assertEquals(stripeHeaders(fixture, account.id), {
      Authorization: "Bearer " + fixture,
    });
    assertThrows(() => stripeHeaders(fixture, null));
    assertEquals(
      stripeHeaders("sk_test_example", account.id)["Stripe-Account"],
      account.id,
    );
  }));

const denial = (
  status = 403,
  message = "Missing permission limited_account_retrieve",
) =>
  Response.json({
    error: { type: "invalid_request_error", message: fixture + " " + message },
  }, { status });
const snapshot = () => ({
  id: "evt_update",
  type: "account.updated",
  created: Math.floor(Date.now() / 1000),
  context: account.id,
  livemode: true,
  object: "event",
  data: { object: { ...account, object: "account" } },
});

Deno.test("restricted account linking reads the latest self-owned update and verifies the live endpoint", () =>
  withDirect(async () => {
    const paths: string[] = [];
    const current = snapshot();
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init);
      assertEquals(request.method, "GET");
      assertEquals(request.headers.get("authorization"), "Bearer " + fixture);
      assert(!request.headers.has("stripe-account"));
      const target = new URL(request.url);
      paths.push(target.pathname);
      if (target.pathname === "/v1/account") return denial();
      if (target.pathname === "/v1/events") {
        assertEquals(target.searchParams.get("type"), "account.updated");
        assertEquals(target.searchParams.get("limit"), "1");
        return Response.json({ data: [current] });
      }
      return Response.json({ data: [endpoint] });
    };
    assertEquals(await inspectDirectStripe(url), {
      id: account.id,
      name: "Test club",
      endpointId: endpoint.id,
      updatedAt: current.created,
    });
    assertEquals(paths, ["/v1/account", "/v1/events", "/v1/webhook_endpoints"]);
    await assertRejects(
      () =>
        getConnectedStripeAccountId(db({
          stripe_user_id: "acct_elsewhere",
          stripe_mode: "live",
          scope: "direct",
          livemode: true,
        })),
      Error,
      "different club",
    );
  }));

Deno.test("untrusted, missing, stale and disabled account updates cannot authorise payment", () =>
  withDirect(async () => {
    const own = snapshot();
    for (
      const patch of [
        null,
        { object: "other" },
        { type: "customer.updated" },
        { context: null },
        { account: account.id },
        { context: "acct_elsewhere" },
        { livemode: false },
        { created: own.created - 30 * 86400 },
        { created: own.created + 600 },
        { data: { object: { ...own.data.object, charges_enabled: false } } },
        { data: { object: { ...own.data.object, payouts_enabled: false } } },
        { data: { object: { ...own.data.object, country: "US" } } },
        { data: { object: { ...own.data.object, capabilities: {} } } },
        { data: { object: { ...own.data.object, object: "customer" } } },
      ]
    ) {
      globalThis.fetch = async (input, init) =>
        new URL(new Request(input, init).url).pathname === "/v1/account"
          ? denial()
          : Response.json({ data: patch ? [{ ...own, ...patch }, own] : [] });
      await assertRejects(() => checkDirectAccount());
    }
  }));

Deno.test("Stripe read errors identify the failing step, omit provider text and never mask auth or IP failures", () =>
  withDirect(async () => {
    for (
      const [status, message, expected] of [
        [401, "Invalid API key", "(401)"],
        [403, "IP address missing permissions", "(403)"],
        [403, "Forbidden", "(403)"],
        [400, "Unknown", "(400)"],
        [429, "Limit", "(429)"],
        [503, "Down", "temporarily unavailable"],
      ] as const
    ) {
      const paths: string[] = [];
      globalThis.fetch = async (input, init) => {
        paths.push(new URL(new Request(input, init).url).pathname);
        return denial(status, message);
      };
      const failure = await assertRejects(
        () => inspectDirectStripe(url),
        Error,
        expected,
      );
      assert(!failure.message.includes(fixture));
      assert(paths.every((path) => path === "/v1/account"));
    }
    for (const resource of ["events", "webhook endpoints"]) {
      globalThis.fetch = async (input, init) => {
        const path = new URL(new Request(input, init).url).pathname;
        if (path === "/v1/account" || resource === "events") return denial();
        return path === "/v1/events"
          ? Response.json({ data: [snapshot()] })
          : denial();
      };
      const failure = await assertRejects(
        () => inspectDirectStripe(url),
        Error,
        resource + " (403)",
      );
      assert(!failure.message.includes(fixture));
    }
  }));

Deno.test("a pinned live endpoint preserves reconciliation only, never readiness or a different account", () =>
  withDirect(async () => {
    const linked = { accountId: account.id, endpointId: endpoint.id };
    for (
      const patch of [{ id: "we_wrong" }, { livemode: false }, {
        application: "ca_other",
      }, null]
    ) {
      globalThis.fetch = async (input, init) => {
        const path = new URL(new Request(input, init).url).pathname;
        if (path === "/v1/account") return denial();
        if (path === "/v1/events") return Response.json({ data: [] });
        assertEquals(path, "/v1/webhook_endpoints/" + endpoint.id);
        return Response.json({ ...endpoint, ...patch });
      };
      if (patch) {
        await assertRejects(() => checkDirectAccount(undefined, false, linked));
      } else {
        assertEquals(
          (await checkDirectAccount(undefined, false, linked)).id,
          account.id,
        );
      }
      await assertRejects(
        () => checkDirectAccount(undefined, true, linked),
        Error,
        patch ? "webhook" : "eligibility",
      );
    }
  }));

Deno.test("only a valid server identity for this project can pin the Stripe account", async () => {
  const identity = {
    accountId: account.id,
    endpointId: endpoint.id,
    name: "Test club",
    country: "AU",
    currency: "aud",
    url: endpoint.url,
  };
  const config = (data: unknown, error?: string) => ({
    rpc: async (name: string) => {
      assertEquals(name, "direct_stripe_identity");
      return { data, error };
    },
  });
  assertEquals(await directStripeIdentity(config(identity), url), identity);
  assertEquals(await directStripeIdentity(config(null), url), null);
  await assertRejects(() =>
    directStripeIdentity(config(null, "unavailable"), url)
  );
  for (
    const patch of [
      { accountId: "bad" },
      { endpointId: "we_../other" },
      { name: "" },
      { country: "US" },
      { currency: "usd" },
      { url: "https://other.invalid" },
    ]
  ) {
    await assertRejects(() =>
      directStripeIdentity(config({ ...identity, ...patch }), url)
    );
  }
});

Deno.test("endpoint proof is independent of account updates and rejects wrong or ambiguous destinations", () =>
  withDirect(async () => {
    const identity = {
      accountId: account.id,
      endpointId: endpoint.id,
      name: "Test club",
      country: "AU",
      currency: "aud",
      url: endpoint.url,
    };
    const client = (retrieved: any, listed: any[], events: any = []) => ({
      webhookEndpoints: {
        retrieve: async (id: string) => {
          assertEquals(id, endpoint.id);
          return retrieved;
        },
        list: async () => ({ data: listed }),
      },
      events: { list: async () => ({ data: events }) },
    } as any);
    assertEquals(
      (await inspectDirectStripe(url, client(endpoint, [endpoint]), identity))
        .id,
      account.id,
    );
    for (
      const patch of [
        { id: "we_other" },
        { application: "ca_x" },
        { livemode: false },
        { url: "https://other.invalid" },
        { status: "disabled" },
      ]
    ) {
      await assertRejects(() =>
        inspectDirectStripe(
          url,
          client({ ...endpoint, ...patch }, [endpoint]),
          identity,
        )
      );
      await assertRejects(() =>
        inspectDirectStripe(
          url,
          client(endpoint, [{ ...endpoint, ...patch }]),
          identity,
        )
      );
    }
    await assertRejects(() =>
      inspectDirectStripe(url, client(endpoint, [endpoint, endpoint]), identity)
    );
    await assertRejects(() =>
      inspectDirectStripe(url, client(endpoint, [endpoint], null), identity)
    );
  }));

Deno.test("without context, card eligibility still requires the bound endpoint, same account and current capabilities", () =>
  withDirect(async () => {
    const linked = { accountId: account.id, endpointId: endpoint.id };
    const own = { ...snapshot(), context: null };
    for (
      const patch of [
        null,
        { context: "acct_elsewhere" },
        { account: account.id },
        { livemode: false },
        { data: { object: { ...own.data.object, id: "acct_elsewhere" } } },
        { data: { object: { ...own.data.object, charges_enabled: false } } },
        { data: { object: { ...own.data.object, payouts_enabled: false } } },
        {
          data: {
            object: {
              ...own.data.object,
              capabilities: { card_payments: "inactive" },
            },
          },
        },
      ]
    ) {
      globalThis.fetch = async (input, init) => {
        const path = new URL(new Request(input, init).url).pathname;
        if (path === "/v1/account") return denial();
        if (path === "/v1/events") {
          return Response.json({ data: [{ ...own, ...patch }] });
        }
        assertEquals(path, "/v1/webhook_endpoints/" + endpoint.id);
        return Response.json(endpoint);
      };
      if (patch) {
        await assertRejects(() => checkDirectAccount(undefined, true, linked));
      } else {
        assertEquals(
          (await checkDirectAccount(undefined, true, linked)).id,
          account.id,
        );
      }
    }
  }));

Deno.test("activation blocks unavailable accounts and disabled, incomplete or ambiguous webhooks", () =>
  withDirect(async () => {
    for (
      const patch of [
        { country: "US" },
        { default_currency: "usd" },
        { charges_enabled: false },
        { payouts_enabled: false },
        { capabilities: {} },
      ]
    ) {
      await assertRejects(() =>
        checkDirectAccount(
          {
            accounts: {
              retrieveCurrent: async () => ({ ...account, ...patch }),
            },
          } as any,
        )
      );
    }
    for (
      const data of [
        [],
        [endpoint, endpoint],
        ...[
          { status: "disabled" },
          { url: "https://other.invalid" },
          { application: "ca_other" },
          { livemode: false },
          { enabled_events: ["checkout.session.completed"] },
        ].map((patch) => [{ ...endpoint, ...patch }]),
      ]
    ) {
      await assertRejects(
        () =>
          inspectDirectStripe(url, {
            accounts: { retrieveCurrent: async () => account },
            webhookEndpoints: { list: async () => ({ data }) },
            events: { list: async () => ({}) },
          } as any),
        Error,
        "webhook",
      );
    }
  }));

Deno.test("only live, own-account events confirmed by Stripe can reach existing handlers", async () => {
  const event = {
    id: "evt_demo",
    type: "checkout.session.completed",
    livemode: true,
    data: { object: { id: "cs_1", amount_total: 1 } },
  };
  const client = (
    result: any,
  ) => ({ events: { retrieve: async () => result } } as any);
  const confirmed = await verifiedDirectEvent(
    event,
    account.id,
    client({ ...event, data: { object: { id: "cs_1", amount_total: 24000 } } }),
  );
  assertStripeEventAccount(confirmed, account.id);
  const scoped = { ...event, context: account.id };
  assertStripeEventAccount(
    await verifiedDirectEvent(scoped, account.id, client(scoped)),
    account.id,
  );
  for (const context of ["", "acct_other", "acct_club/other"]) {
    await assertRejects(() =>
      verifiedDirectEvent({ ...event, context }, account.id, client(scoped))
    );
    await assertRejects(() =>
      verifiedDirectEvent(scoped, account.id, client({ ...event, context }))
    );
  }
  assertEquals((confirmed.data.object as any).amount_total, 24000);
  for (
    const patch of [
      { account: "acct_other" },
      { context: "ctx_other" },
      { livemode: false },
      { type: "refund.failed" },
      { id: "evt_foreign" },
      { data: { object: { id: "cs_other" } } },
    ]
  ) {
    await assertRejects(() =>
      verifiedDirectEvent(event, account.id, client({ ...event, ...patch }))
    );
  }
  await assertRejects(() =>
    verifiedDirectEvent(
      { ...event, account: account.id },
      account.id,
      client(event),
    )
  );
  await assertRejects(() =>
    verifiedDirectEvent(event, account.id, client(null))
  );
});

Deno.test("only portal payments on a shared club account are processed, including reversals", () =>
  withDirect(async () => {
    const unrelated = { metadata: { event: "website_tickets" } };
    assert(!portalCheckout(unrelated));
    assert(!isPortalIntent(unrelated));
    for (
      const metadata of [
        { voucher_id: "v" },
        { flight_log_id: "f" },
        { renewal_order: "r" },
        { crm_payment_type: "xero_invoice_payment" },
        { crm_payment_type: "member_topup" },
      ]
    ) {
      assert(portalCheckout({ metadata }));
    }
    const form = new URLSearchParams({ mode: "payment" });
    addStripeModeMetadata(form, "live");
    assert(
      isPortalIntent({
        metadata: {
          bfc_portal: form.get("payment_intent_data[metadata][bfc_portal]"),
        },
      }),
    );
    assert(
      isPortalIntent({
        metadata: { crm_payment_type: "xero_invoice_payment" },
      }),
    );
    const setup = new URLSearchParams({ mode: "setup" });
    addStripeModeMetadata(setup, "live");
    assert(!setup.has("payment_intent_data[metadata][bfc_portal]"));
  }));

Deno.test("connecting cannot open member checkout or voucher sales", () =>
  withDirect(async () => {
    const evidence = {
      billingActionsEnabled: true,
      directStripe: true,
      stripeConfigured: true,
      stripeAccountId: account.id,
      voucherCheckoutEnabled: false,
    };
    const capabilities = deriveFinancialProviderCapabilities(evidence);
    assert(
      capabilities.stripe.connected && !capabilities.stripe.paymentsAvailable &&
        !capabilities.stripe.voucherCheckoutAvailable,
    );
    assert(
      deriveFinancialProviderCapabilities({
        ...evidence,
        cardPaymentsEnabled: true,
      }).stripe.paymentsAvailable,
    );
    await assertRejects(
      () => getActiveStripeMode(db({ stripe_mode: "live", active: false })),
      Error,
      "Billing & Rates",
    );
    assertEquals(
      (await getActiveStripeMode(db({ stripe_mode: "live", active: true })))
        .mode,
      "live",
    );
  }));

Deno.test("direct AUD voucher totals use active portal rates, with separate Connect prices preserved", () => {
  for (const [i, price] of [180, 250, 300, 240, 335, 400].entries()) {
    const product = {
      is_active: true,
      name: i < 3 ? "Tecnam" : "Archer",
      duration_minutes: [20, 40, 60][i % 3],
      price,
    };
    const fields = voucherPriceFields(product, "price_obsolete", true)!;
    assertEquals(
      fields["line_items[0][price_data][unit_amount]"],
      String(price * 100),
    );
    assertEquals(fields["line_items[0][price_data][currency]"], "aud");
    assertEquals(voucherPriceFields(product, "price_test", false), {
      "line_items[0][price]": "price_test",
    });
    assertEquals(voucherPriceFields(product, "", false), null);
    assertEquals(voucherPriceFields(product, "", false, "test"), fields);
    assertEquals(voucherPriceFields(product, "price_test", false, "test"), { "line_items[0][price]": "price_test" });
    for (
      const patch of [
        { is_active: false },
        { price: 0 },
        { price: NaN },
        { price: 10000000 },
        { name: "" },
        { duration_minutes: 0 },
      ]
    ) {
      assertEquals(
        voucherPriceFields({ ...product, ...patch }, "", true),
        null,
      );
    }
  }
});

Deno.test("voucher fulfilment and the return page require the exact stored session, product and total including extras", () => {
  const voucher = {
    id: "v",
    stripe_mode: "live",
    product_id: "p",
    stripe_checkout_session_id: "cs_1",
    payment_source: "stripe",
    payment_amount: "265.00",
  };
  const session = {
    id: "cs_1",
    status: "open",
    mode: "payment",
    livemode: true,
    url: "https://checkout.stripe.com/example",
    currency: "aud",
    amount_total: 26500,
    client_reference_id: "v",
    metadata: { voucher_id: "v", product_id: "p" },
  };
  assert(validVoucherCheckout(session, "v", "p", 265));
  assert(matchesVoucherCheckout(voucher, session, "live"));
  for (
    const patch of [
      { id: "cs_other" },
      { livemode: false },
      { currency: "usd" },
      { amount_total: 25000 },
      { client_reference_id: "other" },
      { metadata: { voucher_id: "v", product_id: "other" } },
    ]
  ) {
    assert(!matchesVoucherCheckout(voucher, { ...session, ...patch }, "live"));
  }
  assert(!validVoucherCheckout({ ...session, url: null }, "v", "p", 265));
  assert(!matchesVoucherCheckout({ ...voucher, is_test_mode: true }, session, "live"));
});

Deno.test("disabling new payments still allows membership Checkout and delayed BECS reconciliation", () =>
  withDirect(async () => {
    let order: any = {
      id: "renewal",
      period_id: "period",
      state: "processing",
      method: "becs",
      fee: 25000,
      credit: 0,
      gift: 0,
      intent_id: "pi_demo",
      stripe_account: account.id,
      created_at: new Date().toISOString(),
    };
    const intent = {
      id: order.intent_id,
      livemode: true,
      currency: "aud",
      status: "succeeded",
      amount_received: 25000,
      amount: 25000,
      metadata: { renewal_order: order.id },
    };
    const settings = {
      stripe_mode: "live",
      stripe_user_id: account.id,
      livemode: true,
      scope: "direct",
    };
    const client = {
      from(table: string) {
        if (table === "stripe_connect_settings") return db(settings).from();
        if (table === "payment_methods") return db({ active: false }).from();
        assertEquals(table, "renewal_orders");
        const query: any = {
          select: () => query,
          eq: () => query,
          single: async () => ({ data: order }),
          maybeSingle: async () => ({ data: order }),
          update: (data: any) => {
            order = { ...order, ...data };
            return query;
          },
        };
        return query;
      },
    };
    const sent: string[] = [];
    globalThis.fetch = async (input, init) => {
      const req = new Request(input, init);
      const path = new URL(req.url).pathname;
      if (path === "/v1/account") {
        return Response.json({ ...account, charges_enabled: false });
      }
      sent.push(req.method + " " + path);
      if (path === "/v1/payment_intents/pi_demo") return Response.json(intent);
      if (path === "/v1/checkout/sessions/cs_demo/expire") {
        return Response.json({
          id: "cs_demo",
          client_reference_id: order.id,
          status: "expired",
        });
      }
      if (path === "/v1/checkout/sessions/cs_demo") {
        return Response.json({
          id: "cs_demo",
          client_reference_id: order.id,
          status: "complete",
          payment_intent: intent,
        });
      }
      throw new Error("Unexpected Stripe request");
    };
    assertEquals(await stripeAvailable(client), null);
    await assertRejects(
      () => stripeStart(client, order),
      Error,
      "Billing & Rates",
    );
    assert(await renewalWebhook(client, intent, account.id));
    assertEquals(order.state, "received");
    order = {
      ...order,
      state: "checkout",
      session_id: "cs_demo",
      intent_id: null,
    };
    await stripeRefresh(client, order);
    assertEquals(order.state, "received");
    order = { ...order, state: "checkout", intent_id: null };
    await closeCheckout(client, order);
    assertEquals(order.state, "failed");
    assertEquals(sent, [
      "GET /v1/payment_intents/pi_demo",
      "GET /v1/checkout/sessions/cs_demo",
      "POST /v1/checkout/sessions/cs_demo/expire",
    ]);
  }));
