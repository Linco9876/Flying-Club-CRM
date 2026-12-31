// Run with deno run --node-modules-dir=false tests/voucher-journey.mjs.
// Real edge functions, isolated provider doubles. No --allow-net or environment access.
// tests/database/trial-voucher-terms.sql separately exercises the actual booking RPC.
import assert from "node:assert/strict";
import { trialVoucherSlotMinutes } from "../supabase/functions/_shared/trialVoucherTerms.ts";
const values = {
  SUPABASE_URL: "https://voucher-fixture.invalid",
  SUPABASE_SERVICE_ROLE_KEY: "synthetic-service-role",
  SUPABASE_ANON_KEY: "synthetic-anonymous",
  STRIPE_TEST_SECRET_KEY: "sk_test_fixture",
  STRIPE_TEST_WEBHOOK_SECRET: "whsec_testfixture",
  STRIPE_LIVE_DIRECT_KEY: "rk_live_fixture",
  STRIPE_LIVE_DIRECT_WEBHOOK_SECRET: "whsec_fixture",
  TRIAL_VOUCHER_INTERNAL_SECRET: "synthetic_fixture_delivery_key",
  PUBLIC_SITE_URL: "https://voucher-fixture.invalid",
  PUSH_WORKER_SECRET: "fixture-worker",
  BREVO_API_KEY: "synthetic_brevo_key",
};
Deno.env.get = (key) => values[key];

const ids = { product: crypto.randomUUID(), aircraft: crypto.randomUUID(), instructor: crypto.randomUUID() };
const stripe = {
  id: true,
  stripe_mode: "live",
  livemode: true,
  stripe_user_id: "acct_fixture",
  scope: "direct",
  direct_webhook_endpoint_id: "we_club",
  voucher_checkout_enabled: true,
  allow_test_mode_xero_sync: false,
};
const product = {
  id: ids.product,
  name: "Tecnam Trial Instructional Flight",
  aircraft_mode: "tecnam",
  aircraft_ids: [ids.aircraft],
  instructor_ids: [ids.instructor],
  duration_minutes: 40,
  price: 250,
  is_active: true,
};
const aircraft = {
  id: ids.aircraft,
  registration: "24-0001",
  make: "Tecnam",
  model: "P92",
  status: "serviceable",
};
const bookings = [];
const users = [
  { id: ids.instructor, name: "Fixture Instructor", role: "instructor", is_active: true },
  { id: "guest-placeholder", email: "guest-booking-placeholder@membersflight.local", is_active:false, portal_access_scope:"guest_placeholder" },
];
const vouchers = [];
const events = [];
const captured = { checkouts: [], emails: [], authCalls: [] };
let beforeDeliveryClaim;
let lookupOverride;
let failNextEmail = false, failNextMove = false, prepareInternalPlaceholder = false;
const stripeEvents = new Map();
const ds = {
  stripe_connect_settings: [stripe],
  financial_operation_controls: [{ id: true, billing_actions_enabled: false }],
  trial_flight_voucher_products: [product],
  aircraft: [aircraft],
  endorsements: [],
  instructor_weekly_schedules: Array.from({ length: 7 }, (_, day_of_week) => ({
    user_id: ids.instructor,
    day_of_week,
    is_available: true,
    start_time: "09:00",
    end_time: "17:00",
  })),
  instructor_absences: [],
  instructor_schedule_changes: [],
  duty_clock_locations: [],
  bookings,
  aircraft_downtime: [],
  users,
  students: [],
  user_roles: [],
  trial_flight_vouchers: vouchers,
  trial_flight_voucher_stripe_events: events,
  trial_flight_voucher_product_addons: [],
  trial_flight_voucher_addons: [],
  organisation_settings: [],
  booking_calendar_links: [],
  guest_booking_email_deliveries: [],
};

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
const noContent = () => new Response(null, { status: 204 });
const handlers = new Map();
let registering;
Deno.serve = (opts) => {
  handlers.set(registering, opts);
  return {};
};

async function bookingRpc(body) {
  const voucher = vouchers.find((v) => v.id === body.p_voucher_id);
  assert.equal(voucher.status, "redeemed");
  assert.equal(body.p_student_id, null);
  assert.ok(!voucher.redeemed_by_user_id && voucher.booking_guest_email && voucher.booking_guest_name);
  assert.ok(!body.p_notes.includes(voucher.code));
  assert.equal(
    Date.parse(body.p_end_time) - Date.parse(body.p_start_time),
    trialVoucherSlotMinutes(ds.trial_flight_voucher_products.find(row => row.id === voucher.product_id).duration_minutes) * 60000,
  );
  const id = crypto.randomUUID();
  bookings.push({
    id,
    trial_flight_voucher_id: voucher.id,
    student_id: "guest-placeholder",
    is_guest_booking: true,
    guest_name: voucher.booking_guest_name,
    guest_email: voucher.booking_guest_email,
    guest_phone: voucher.booking_guest_phone,
    status: "confirmed",
    aircraft_id: body.p_aircraft_id,
    instructor_id: body.p_instructor_id,
    flight_logged: false,
    deleted_at: null,
    start_time: body.p_start_time,
    end_time: body.p_end_time,
    payment_type: "Gift Voucher",
  });
  ds.guest_booking_email_deliveries.push({
    id:crypto.randomUUID(),booking_id:id, delivery_kind:"confirmation",status:"pending",
    source:"trial_voucher_confirmation_fallback",recipient_email:voucher.booking_guest_email,
    booking_start_time:body.p_start_time,booking_end_time:body.p_end_time,
  });
  Object.assign(voucher, { status: "booked", booked_booking_id: id });
  return json(id);
}

function matches(row, params) {
  for (const [key, compare] of params) {
    if (["select", "order", "limit", "offset", "on_conflict"].includes(key)) continue;
    if (key === "or") {
      const conditions = compare.slice(1, -1).split(",");
      if (
        !conditions.some((expr) =>
          matches(row, [[expr.slice(0, expr.indexOf(".")), expr.slice(expr.indexOf(".") + 1)]])
        )
      ) return false;
      continue;
    }
    const dot = compare.indexOf(".");
    const value = compare.slice(dot + 1);
    const subject = row[key];
    switch (compare.slice(0, dot)) {
      case "not":
        if (value === "is.null" && subject == null) return false;
        break;
      case "is":
        if (value === "null" && subject != null) return false;
        break;
      case "eq":
        if (String(subject) !== value) return false;
        break;
      case "neq":
        if (String(subject) === value) return false;
        break;
      case "in":
        if (!value.slice(1, -1).split(",").includes(String(subject))) return false;
        break;
      case "lt":
        if (!(subject != null && subject < value)) return false;
        break;
      case "lte":
        if (!(subject != null && subject <= value)) return false;
        break;
      case "gt":
        if (!(subject != null && subject > value)) return false;
        break;
      case "gte":
        if (!(subject != null && subject >= value)) return false;
        break;
    }
  }
  return true;
}

globalThis.fetch = async (input, init) => {
  const req = new Request(input, init);
  const url = new URL(req.url);
  const method = req.method;
  if (url.hostname === "api.stripe.com" && url.pathname.startsWith("/v1/checkout/sessions/")) {
    const saved = captured.checkouts.find((c) => c.id === url.pathname.split("/").at(-1));
    return json({ ...saved.session, status: "complete", payment_status: "paid", payment_intent: "pi_return", ...lookupOverride });
  }
  if (url.hostname === "api.stripe.com" && url.pathname.startsWith("/v1/events/")) {
    return json(stripeEvents.get(url.pathname.split("/").at(-1)));
  }
  if (url.hostname === "api.stripe.com" && url.pathname === "/v1/account") {
    return json({
      id: stripe.stripe_user_id,
      country: "AU",
      default_currency: "aud",
      charges_enabled: true,
      payouts_enabled: true,
      capabilities: { card_payments: "active" },
    });
  }
  if (url.hostname === "api.stripe.com" && url.pathname === "/v1/webhook_endpoints/we_club") {
    return json({
      id: "we_club",
      status: "enabled",
      livemode: true,
      application: null,
      url: values.SUPABASE_URL + "/functions/v1/trial-voucher-stripe-webhook",
    });
  }
  if (url.hostname === "api.stripe.com" && url.pathname === "/v1/checkout/sessions" && method === "POST") {
    assert.equal(req.headers.get("stripe-account"), stripe.livemode ? null : stripe.stripe_user_id);
    assert.equal(req.headers.get("authorization"), stripe.livemode ? "Bearer rk_live_fixture" : "Bearer sk_test_fixture");
    const form = new URLSearchParams(await req.text());
    const id = "cs_test_fixture_" + (captured.checkouts.length + 1);
    const session = {
      id,
      status: "open",
      livemode: stripe.livemode,
      mode: "payment",
      currency: "aud",
      amount_total: [...form].filter(([k]) => k.endsWith("[unit_amount]")).reduce(
        (sum, [, v]) => sum + Number(v),
        0,
      ),
      client_reference_id: form.get("client_reference_id"),
      metadata: Object.fromEntries(
        [...form].filter(([k]) => k.startsWith("metadata[")).map(([k, v]) => [k.slice(9, -1), v]),
      ),
    };
    captured.checkouts.push({ id, form, session });
    return json({ ...session, url: "https://stripe-fixture.invalid/" + id });
  }
  if (url.hostname === "api.brevo.com" && url.pathname === "/v3/smtp/email" && method === "POST") {
    if (failNextEmail) {
      failNextEmail = false;
      return json({ message: "Temporary delivery failure" }, 503);
    }
    captured.emails.push(await req.json());
    return json({ messageId: "fixture" }, 201);
  }
  if (url.hostname !== "voucher-fixture.invalid") {
    throw new Error("Unexpected provider in rehearsal: " + url.hostname);
  }
  const [, surface, , path, rpc] = url.pathname.split("/");
  if (surface === "functions") return handlers.get(path)(req);
  if (surface === "auth") {
    if (prepareInternalPlaceholder && path === "admin" && rpc === "users" && method === "POST") {
      const { email } = await req.json();
      assert.equal(email, "guest-booking-placeholder@membersflight.local");
      captured.authCalls.push("shared disabled placeholder");
      return json({ id: crypto.randomUUID(), email, aud: "authenticated" });
    }
    captured.authCalls.push(path);
    throw new Error("Voucher booking must never use portal authentication");
  }
  if (surface !== "rest") throw new Error("Unexpected fixture path: " + url.pathname);
  if (path === "rpc") {
    const body = await req.json();
    if (rpc === "trial_voucher_instructor_available_for_slot") {
      return json(true);
    }
    if (rpc === "book_trial_flight_voucher_slot") return bookingRpc(body);
    throw new Error("Unexpected fixture RPC " + rpc);
  }
  if (!(path in ds)) throw new Error("Unexpected fixture table " + path);
  const list = ds[path];
  const object = req.headers.get("accept")?.includes("vnd.pgrst.object");
  const hasSelect = url.searchParams.has("select");
  function withJoins(row) {
    return path === "trial_flight_vouchers" &&
        url.searchParams.get("select")?.includes("trial_flight_voucher_products(")
      ? { ...row, trial_flight_voucher_products: ds.trial_flight_voucher_products.find(p => p.id === row.product_id) }
      : row;
  }
  if (method === "GET") {
    const rows = list.filter((r) => matches(r, url.searchParams)).map(withJoins);
    return json(object ? rows[0] ?? null : rows);
  }
  if (method === "POST") {
    const input = await req.json();
    const rows = Array.isArray(input) ? input : [input];
    for (const row of rows) {
      row.id ||= crypto.randomUUID();
      if (path === "trial_flight_vouchers") row.delivery_revision ??= 0;
      if (path === "trial_flight_voucher_stripe_events" && list.some((r) => r.id === row.id)) {
        return json({ code: "23505", message: "Duplicate fixture event" }, 409);
      }
      const current = list.find((r) => r.id === row.id);
      if (current) Object.assign(current, row);
      else list.push(row);
    }
    return hasSelect ? json(object ? rows[0] : rows, 201) : noContent();
  }
  if (method === "PATCH") {
    const body = await req.json();
    if (path === "trial_flight_vouchers" && body.email_delivery_claimed_at && beforeDeliveryClaim) {
      beforeDeliveryClaim();
      beforeDeliveryClaim = undefined;
    }
    if (path === "bookings" && failNextMove) {
      failNextMove = false;
      return json({ code: "23P01", message: "That time is no longer available" }, 409);
    }
    const rows = list.filter((r) => matches(r, url.searchParams));
    rows.forEach((r) => Object.assign(r, body));
    return hasSelect ? json(object ? rows[0] ?? null : rows) : noContent();
  }
  throw new Error("Unexpected fixture method " + method + " " + path);
};

for (
  const name of [
    "create-trial-voucher-checkout",
    "trial-voucher-stripe-webhook",
    "trial-voucher-public",
    "send-trial-voucher-email",
  ]
) {
  registering = name;
  await ({
    "create-trial-voucher-checkout": () =>
      import("../supabase/functions/create-trial-voucher-checkout/index.ts"),
    "trial-voucher-stripe-webhook": () => import("../supabase/functions/trial-voucher-stripe-webhook/index.ts"),
    "trial-voucher-public": () => import("../supabase/functions/trial-voucher-public/index.ts"),
    "send-trial-voucher-email": () => import("../supabase/functions/send-trial-voucher-email/index.ts"),
  })[name]();
  assert.equal(typeof handlers.get(name), "function");
}

async function invoke(name, body, headers = {}) {
  const r = await fetch(values.SUPABASE_URL + "/functions/v1/" + name, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const data = await r.json();
  return { code: r.status, json: data };
}
const pub = (body, headers) => invoke("trial-voucher-public", body, headers);
const checkout = (body) =>
  invoke("create-trial-voucher-checkout", {
    productId: ids.product,
    purchaserName: "Fixture Buyer",
    purchaserEmail: "buyer@example.test",
    ...body,
  });
async function signedEvent(
  checkoutRow,
  paymentStatus = "paid",
  eventSuffix = "paid",
  type = "checkout.session.completed",
) {
  const event = {
    id: "evt_" + checkoutRow.id.replaceAll("_", "") + eventSuffix.replace(/[^a-z0-9]/gi, ""),
    type,
    livemode: stripe.livemode,
    ...(!stripe.livemode ? { account: stripe.stripe_user_id } : {}),
    data: {
      object: {
        ...checkoutRow.session,
        status: "complete",
        payment_status: paymentStatus,
        payment_intent: "pi_" + checkoutRow.id,
      },
    },
  };
  stripeEvents.set(event.id, event);
  const timestamp = Math.floor(Date.now() / 1000);
  const buffer = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    buffer.encode(stripe.livemode ? values.STRIPE_LIVE_DIRECT_WEBHOOK_SECRET : values.STRIPE_TEST_WEBHOOK_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const hmac = await crypto.subtle.sign("HMAC", key, buffer.encode(timestamp + "." + JSON.stringify(event)));
  const sig = Array.from(new Uint8Array(hmac), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return await invoke("trial-voucher-stripe-webhook", event, {
    "stripe-signature": "t=" + timestamp + ",v1=" + sig,
  });
}

const date = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Australia/Melbourne",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
}).format(new Date(Date.now() + 5 * 86400000));
stripe.voucher_checkout_enabled = false;
assert.equal((await checkout({})).code, 409);
assert.equal(captured.checkouts.length, 0);
stripe.voucher_checkout_enabled = true;

for (
  const invalid of [
    { purchaserEmail: "invalid" },
    { sendToRecipient: true },
    { sendToRecipient: true, recipientEmail: "bad address" },
    { sendToRecipient: true, recipientEmail: "valid@example.test", recipientDeliveryAt: "2020-01-01" },
    { checkoutIntent: "book_now" },
  ]
) assert.equal((await checkout(invalid)).code, 400);
assert.equal(captured.checkouts.length, 0);
const gift = await checkout({ checkoutIntent: "gift_certificate" });
assert.equal(gift.code, 200, JSON.stringify(gift.json));
const giftStripe = captured.checkouts[0];
assert.equal(giftStripe.form.get("line_items[0][price_data][unit_amount]"), "25000");
assert.equal(giftStripe.form.get("metadata[stripe_mode]"), "live");
assert.equal((await pub({ action: "verify", code: vouchers[0].code })).code, 409);
assert.equal((await signedEvent(giftStripe, "unpaid", "unpaid")).json.pending, true);
assert.equal(captured.emails.length, 0);
const wrongPrice = { ...giftStripe, session: { ...giftStripe.session, amount_total: 100 } };
assert.equal((await signedEvent(wrongPrice, "paid", "wrong")).code, 409);
assert.equal(captured.emails.length, 0);
const paidGift = await signedEvent(giftStripe);
assert.equal(paidGift.code, 200, JSON.stringify(paidGift.json));
assert.equal(paidGift.json.paymentStatus, "paid");
assert.equal(captured.emails.length, 1);
assert.equal((await signedEvent(giftStripe)).json.duplicate, true);
assert.equal(captured.emails.length, 1);
assert.equal(vouchers[0].payment_amount, 250);

assert.equal(captured.emails[0].to[0].email, "buyer@example.test");
assert.ok(captured.emails[0].htmlContent.includes(vouchers[0].code));
assert.ok(captured.emails[0].htmlContent.includes("/trial-flight-voucher?voucherCode="));
const paidAt = vouchers[0].paid_at;
assert.equal((await signedEvent(giftStripe, "paid", "again")).code, 200);
assert.equal((await signedEvent(giftStripe, "unpaid", "late", "checkout.session.expired")).json.ignored, true);
assert.equal(vouchers[0].paid_at, paidAt);
assert.equal(vouchers[0].payment_status, "paid");
assert.equal(captured.emails.length, 1);
const usersBeforeClaim = structuredClone(users);
assert.equal((await pub({action:"availability",code:vouchers[0].code,date})).code,409);
assert.equal((await pub({action:"redeem",code:vouchers[0].code,fullName:"Guest",email:"bad",phone:"123"})).code,400);
const redeem = await pub({
  action: "redeem",
  code: vouchers[0].code,
  fullName: "Fixture Recipient",
  email: "recipient@example.test",
  phone: "0400000000",
});
assert.equal(redeem.code, 200, JSON.stringify(redeem.json));
assert.equal(redeem.json.voucher.guestDetailsRequired, false);
assert.ok(redeem.json.availabilityWindow);
assert.deepEqual(users, usersBeforeClaim);
assert.equal(ds.students.length, 0);
assert.equal(ds.user_roles.length, 0);
assert.equal(captured.emails.length, 1);
const burst = await Promise.all(Array.from({length:13}, () => pub({action:"verify",code:vouchers[0].code})));
assert.ok(burst.every(x => x.code === 200 && x.json.voucher.status === "redeemed" && !JSON.stringify(x.json).includes("@")));
assert.equal((await pub({action:"resend-setup",code:vouchers[0].code})).code,400);
assert.equal((await pub({ action: "redeem", code: vouchers[0].code, email:"other@example.test",fullName:"Other",phone:"0400000000" })).code, 409);
assert.equal(vouchers[0].booking_guest_email, "recipient@example.test");
assert.equal(captured.emails.length,1);
assert.deepEqual(captured.authCalls,[]);
console.log("PASS guest claim, 13 repeat lookups, no setup requests or contact changes");
// Directory and roster order deliberately disagree with the product's priority.
const preferred = { id: crypto.randomUUID(), name: "Zoe Preferred", role: "senior_instructor", is_active: true };
users.push(preferred);
product.instructor_ids = [crypto.randomUUID(), preferred.id, ids.instructor];
const preferredRoster = ds.instructor_weekly_schedules.map(row => ({ ...row, user_id: preferred.id }));
ds.instructor_weekly_schedules.push(...preferredRoster);
const listTimes = async () => {
  const result = await pub({ action: "book-now-availability", productId: ids.product, date });
  assert.equal(result.code, 200, JSON.stringify(result.json));
  return result.json.slots;
};
const ranked = await listTimes();
assert.ok(ranked.length > 4);
assert.equal(new Set(ranked.map(slot => slot.startTime)).size, ranked.length);
assert.ok(ranked.every(slot => slot.instructorId === preferred.id));
const { startTime, endTime } = ranked[0];
function expectFallback(slots) {
  assert.equal(slots[0].startTime, startTime);
  assert.equal(slots[0].instructorId, ids.instructor);
  assert.equal(slots.at(-1).instructorId, preferred.id);
}
preferredRoster.forEach(row => row.start_time = "09:15");
const staggered = await listTimes();
assert.equal(staggered[0].instructorId, ids.instructor);
assert.equal(staggered.find(slot => slot.startTime === ranked[1].startTime).instructorId, preferred.id);
preferredRoster.forEach(row => row.start_time = "10:00");
expectFallback(await listTimes());
preferredRoster.forEach(row => row.start_time = "09:00");
ds.instructor_absences.push({ instructor_id: preferred.id, start_date: date, end_date: date, start_time: "10:00", end_time: "10:30" });
expectFallback(await listTimes()); // Blocks the last 15 minutes of the first slot.
ds.instructor_absences.length = 0;
bookings.push({ instructor_id: preferred.id, status: "confirmed", start_time: startTime, end_time: endTime });
expectFallback(await listTimes());
bookings.pop();
vouchers.push({
  checkout_intent: "book_now", payment_status: "pending", held_instructor_id: preferred.id,
  held_start_time: startTime, held_end_time: endTime, hold_expires_at: new Date(Date.now() + 120000).toISOString(),
});
expectFallback(await listTimes());
vouchers.pop();
preferred.is_active = false;
assert.equal((await listTimes())[0].instructorId, ids.instructor);
preferred.is_active = true;
preferred.role = "admin";
assert.equal((await listTimes())[0].instructorId, ids.instructor);
ds.user_roles.push({ user_id: preferred.id, role: "instructor" });
assert.equal((await listTimes())[0].instructorId, preferred.id);
ds.user_roles.pop();
preferred.role = "senior_instructor";
aircraft.required_endorsement_type = "test-endorsement";
assert.deepEqual(await listTimes(), []);
ds.endorsements.push(
  { student_id: ids.instructor, type: "test-endorsement", is_active: true },
  { student_id: preferred.id, type: "test-endorsement", is_active: true, expiry_date: new Date(Date.parse(date) - 86400000).toISOString().slice(0, 10) },
);
assert.equal((await listTimes())[0].instructorId, ids.instructor);
ds.endorsements[1].expiry_date = date;
assert.equal((await listTimes())[0].instructorId, preferred.id);
ds.endorsements.length = 0;
delete aircraft.required_endorsement_type;
console.log("PASS instructor priority, fallback, schedule, absence, conflicts, holds, roles and flight-date endorsement");

const availability = await pub({ action: "availability", code: vouchers[0].code, date });
assert.equal(availability.code, 200, JSON.stringify(availability.json));
assert.ok(availability.json.slots.length > 4);
const firstSlot = availability.json.slots[0];
assert.equal(firstSlot.instructorId, preferred.id);
// A client cannot bypass the ranked assignment by passing another instructor.
const book = await pub({ action: "book", code: vouchers[0].code, ...firstSlot, instructorId: ids.instructor });
assert.equal(book.json.booking?.instructorId, preferred.id);
assert.equal(bookings[0].instructor_id, preferred.id);
assert.equal(book.code, 200, JSON.stringify(book.json));
assert.equal(book.json.confirmationEmailSent, true, JSON.stringify(book.json));
assert.equal(bookings.length, 1);
assert.equal(bookings[0].payment_type, "Gift Voucher");
assert.equal(ds.guest_booking_email_deliveries[0].status, "sent");
assert.equal((Date.parse(bookings[0].end_time) - Date.parse(bookings[0].start_time)) / 60000, 75);
assert.equal((await pub({ action: "book", code: vouchers[0].code, ...firstSlot })).code, 409);
assert.equal(captured.emails.at(-1).to[0].email, "recipient@example.test");
const code = vouchers[0].code;
const change = await pub({ action: "reschedule-availability", code, date });
assert.equal(change.code, 200, JSON.stringify(change.json));
const nextSlot = change.json.slots[0];
assert.ok(nextSlot && nextSlot.startTime !== firstSlot.startTime);
assert.equal(nextSlot.instructorId, preferred.id);
product.instructor_ids = [ids.instructor, preferred.id];
assert.equal(bookings[0].instructor_id, preferred.id); // Priority changes never move a confirmed flight.
const move = { action: "reschedule", code, ...nextSlot };
const initialBooking = structuredClone(bookings[0]);
failNextMove = true;
assert.equal((await pub(move)).code, 409);
assert.deepEqual(bookings[0], initialBooking);
assert.equal(vouchers[0].booked_booking_id, initialBooking.id);
// The booking-change trigger also queues a fallback email for the new slot.
ds.guest_booking_email_deliveries.push({
  id:"scheduled-confirmation",booking_id:initialBooking.id,delivery_kind:"confirmation",status:"pending",
  booking_start_time:nextSlot.startTime,booking_end_time:nextSlot.endTime,recipient_email:"recipient@example.test",
});
const moved = await pub(move);
assert.equal(moved.code, 200, JSON.stringify(moved.json));
assert.equal(moved.json.bookingId, initialBooking.id);
assert.equal(bookings[0].instructor_id, ids.instructor);
assert.equal(moved.json.booking.instructorId, ids.instructor);
assert.equal(ds.guest_booking_email_deliveries.find(row => row.id === "scheduled-confirmation").status, "sent");
assert.equal(bookings[0].start_time, nextSlot.startTime);
assert.equal(captured.emails.at(-1).to[0].email, "recipient@example.test");
const reopened = await pub({ action: "verify", code });
assert.equal(reopened.json.booking.bookingId, initialBooking.id);
assert.ok(!JSON.stringify(reopened.json).includes("@"));
assert.equal(bookings[0].is_guest_booking,true);
assert.equal((await pub({...move, code:"BFC-NOT-A-VOUCHER"})).code,404);
bookings[0].is_guest_booking = false;
assert.equal((await pub({action:"verify",code})).json.booking,null);
assert.equal((await pub(move)).code,409);
bookings[0].is_guest_booking = true;
const savedStart = bookings[0].start_time;
bookings[0].start_time = new Date(Date.now() + 86400000).toISOString();
assert.equal((await pub(move)).code, 409);
bookings[0].start_time = savedStart;
console.log(
  "PASS guest lookup, promotion protection, booking owner email, conflict rollback, reschedule and cutoff",
);
console.log("PASS gift checkout → verified payment → voucher delivery → guest details → booking");

const lastSlots = await pub({ action: "book-now-availability", productId: ids.product, date });
const nowSlot = lastSlots.json.slots.at(-1);
const timedBuy = { checkoutIntent: "book_now", slot: nowSlot };
users.push({ id:"existing-member",name:"Existing member",email:"direct@example.test",portal_access_scope:"full",is_active:true });
const beforeDirect = structuredClone(users);
assert.equal(
  (await checkout({ ...timedBuy, slot: { ...nowSlot, startTime: new Date().toISOString() } })).code,
  409,
);
ds.aircraft_downtime.push({
  aircraft_id: ids.aircraft,
  starts_at: nowSlot.startTime,
  ends_at: nowSlot.endTime,
});
assert.equal((await checkout(timedBuy)).code, 409);
ds.aircraft_downtime.length = 0;
assert.equal(nowSlot.instructorId, ids.instructor);
product.instructor_ids = [preferred.id, ids.instructor];
const nowCheckout = await checkout({
  checkoutIntent: "book_now",
  purchaserEmail: "direct@example.test",
  slot: nowSlot,
});
assert.equal(nowCheckout.code, 200, JSON.stringify(nowCheckout.json));
assert.equal(vouchers[1].held_instructor_id, preferred.id);
product.instructor_ids = [ids.instructor, preferred.id]; // Honour an existing hold through payment.
const nowStripe = captured.checkouts.at(-1);
assert.equal(
  Number(nowStripe.form.get("expires_at")),
  Math.floor(Date.parse(vouchers[1].hold_expires_at) / 1000),
);
assert.equal((await checkout({ checkoutIntent: "book_now", slot: nowSlot })).code, 409);
const settled = await signedEvent(nowStripe);
assert.equal(settled.code, 200, JSON.stringify(settled.json));
assert.ok(settled.json.email.bookingId);
assert.equal(bookings.length, 2);
assert.equal(vouchers[1].status, "booked");
assert.equal(bookings[1].instructor_id, preferred.id);
assert.equal((await signedEvent(nowStripe)).json.duplicate, true);
assert.equal(bookings.length, 2);
assert.equal(nowStripe.form.get("excluded_payment_method_types[]"), "au_becs_debit");
assert.deepEqual(users,beforeDirect);
assert.deepEqual(captured.authCalls,[]);
assert.equal(bookings[1].guest_email,"direct@example.test");
assert.equal(bookings[1].is_guest_booking,true);
const fallback = ds.guest_booking_email_deliveries.filter(row=>row.booking_id === bookings[1].id);
assert.equal(fallback.length,1);
assert.equal(fallback[0].status,"sent");
assert.equal(ds.students.length,0);
assert.equal(ds.user_roles.length,0);
assert.equal(captured.emails.at(-1).to[0].email, "direct@example.test");
console.log("PASS Book now checkout expiry → slot hold → verified payment → one booking");
// A fresh club may not have made its first staff-entered visitor booking.
users.splice(users.findIndex(u => u.portal_access_scope === "guest_placeholder"), 1);
prepareInternalPlaceholder = true;
for (const separateRecipient of [false, true]) {
  const slots = await pub({ action:"book-now-availability", productId: ids.product, date });
  const result = await checkout({
    checkoutIntent:"book_now", slot:slots.json.slots.at(-1),
    purchaserEmail:"parent@example.test", recipientName:"Guest Flyer",
    sendToRecipient:separateRecipient, recipientEmail:"guest@example.test",
  });
  assert.equal(result.code,200,JSON.stringify(result.json));
  failNextEmail = true;
  const paid = await signedEvent(captured.checkouts.at(-1));
  assert.equal(paid.code,200,JSON.stringify(paid.json));
  const receipt = ds.guest_booking_email_deliveries.find(row => row.booking_id === paid.json.email.bookingId);
  assert.equal(receipt.recipient_email,separateRecipient ? "guest@example.test" : "parent@example.test");
  assert.equal(receipt.status,separateRecipient ? "sent" : "pending");
  assert.equal(users.filter(u=>u.portal_access_scope==="guest_placeholder" && u.is_active===false).length,1);
  assert.deepEqual(captured.authCalls,["shared disabled placeholder"]);
}
prepareInternalPlaceholder = false;
console.log("PASS first visitor setup, successful guest delivery deduplication and failed confirmation fallback");
const recipientEmail = "flyer@example.test";
const future = new Date(Date.now() + 86400000).toISOString();
const due = () =>
  invoke("send-trial-voucher-email", { action: "send-due" }, {
    "x-push-worker-secret": values.PUSH_WORKER_SECRET,
  });
const count = captured.emails.length;
assert.equal(
  (await checkout({ sendToRecipient: true, recipientEmail: "original@example.test" })).code,
  200,
);
const scheduled = vouchers.at(-1);
// The original checkout still has the old address. Only the saved voucher
// determines delivery after the admin corrects it and schedules a future gift.
Object.assign(scheduled, { recipient_email: "first-edit@example.test", recipient_delivery_at: future, delivery_revision: 1 });
assert.equal((await signedEvent(captured.checkouts.at(-1))).json.email.scheduled, true);
assert.equal((await due()).json.sent, 0);
assert.equal(captured.emails.length, count);
scheduled.recipient_delivery_at = new Date(Date.now() - 60000).toISOString();
beforeDeliveryClaim = () => {
  Object.assign(scheduled, { recipient_email: recipientEmail, recipient_delivery_at: future, delivery_revision: 2 });
};
assert.equal((await due()).json.sent, 0);
assert.equal(captured.emails.length, count);
assert.equal((await due()).json.sent, 0);
assert.equal(scheduled.delivery_revision, 2);
scheduled.recipient_delivery_at = new Date(Date.now() - 60000).toISOString();
failNextEmail = true;
assert.equal((await due()).json.failed, 1);
assert.equal(scheduled.email_delivery_claimed_at, null);
const runs = await Promise.all([due(), due()]);
assert.equal(runs.reduce((total, r) => total + r.json.sent, 0), 1);
assert.equal((await due()).json.sent, 0);
assert.equal(captured.emails.length, count + 1);
assert.equal(captured.emails.at(-1).to[0].email, recipientEmail);
assert.ok(scheduled.delivered_at);
console.log("PASS scheduled send, provider failure, retry, concurrent workers, one recipient email");
assert.equal((await checkout({ sendToRecipient: true, recipientEmail })).code, 200);
const immediate = captured.checkouts.at(-1);
failNextEmail = true;
assert.equal((await signedEvent(immediate)).code, 500);
assert.equal((await signedEvent(immediate)).code, 200);
assert.equal(captured.emails.length, count + 2);
assert.equal(captured.emails.at(-1).to[0].email, recipientEmail);
const delivered = vouchers.at(-1);
delivered.payment_status = "refunded";
assert.equal((await signedEvent(immediate, "paid", "retry")).json.ignored, true);
assert.equal((await pub({ action: "verify", code: delivered.code })).code, 410);
assert.equal(delivered.payment_status, "refunded");
console.log("PASS immediate gift, delivery retry and stale payment after refund");
assert.equal((await checkout({ expectedTotalCents: 24900 })).code, 409);
const addonId = crypto.randomUUID();
ds.trial_flight_voucher_product_addons.push({
  product_id: ids.product,
  addon_id: addonId,
  addon: {
    id: addonId,
    name: "Photo package",
    price: 15,
    is_active: true,
  },
});
assert.equal((await checkout({ addonIds: [addonId], expectedTotalCents: 26500 })).code, 200);
const withExtra = captured.checkouts.at(-1);
assert.equal(withExtra.session.amount_total, 26500);
const beforeReturn = captured.emails.length;
const returned = await pub({ action: "checkout-status", sessionId: withExtra.id });
assert.equal(returned.json.checkout.paymentStatus, "paid", JSON.stringify(returned.json));
assert.equal((await signedEvent(withExtra)).code, 200);
assert.equal(captured.emails.length, beforeReturn + 1);
assert.ok(captured.emails.at(-1).htmlContent.includes("Photo package"));
console.log("PASS add-on price, stale total rejection, checkout return before webhook, single delivery");
// A 40 → 60 minute checkout sells one 60 minute voucher. Extras are scoped
// to that final flight, and the shorter product's calendar is never reserved.
const long = { ...product, id: crypto.randomUUID(), duration_minutes: 60, price: 300, instructor_ids: [preferred.id] };
const hidden = { ...long, id: crypto.randomUUID(), is_active: false };
const shorter = { ...long, id: crypto.randomUUID(), duration_minutes: 20 };
const cheaper = { ...long, id: crypto.randomUUID(), price: 249 };
ds.trial_flight_voucher_products.push(long, hidden, shorter, cheaper);
const upgrade = {
  productId: long.id, upgradeFromProductId: product.id, expectedUpgradeCents: 5000,
  originalFlightMinutes: 40, expectedFlightMinutes: 60, expectedTotalCents: 30000,
};
const beforeOffers = { checkouts: captured.checkouts.length, vouchers: vouchers.length };
assert.equal((await checkout(upgrade)).code, 409);
product.upgrade_product_ids = [hidden.id, long.id, shorter.id, cheaper.id, product.id];
const catalogue = await pub({ action: "products" });
assert.equal(catalogue.code, 200, JSON.stringify(catalogue.json));
assert.deepEqual(catalogue.json.products.find(item => item.id === product.id).upgradeProductIds, [long.id]);
for (const invalid of [
  { expectedUpgradeCents: 1 }, { expectedTotalCents: 5000 }, { expectedTotalCents: undefined },
  { originalFlightMinutes: 20 }, { expectedFlightMinutes: 40 }, { addonIds: [addonId] },
  { productId: shorter.id, expectedFlightMinutes: 20 },
]) assert.equal((await checkout({ ...upgrade, ...invalid })).code, 409, JSON.stringify(invalid));
product.price = 245;
assert.equal((await checkout(upgrade)).code, 409);
product.price = 250;
assert.equal(captured.checkouts.length, beforeOffers.checkouts);
assert.equal(vouchers.length, beforeOffers.vouchers);

ds.trial_flight_voucher_product_addons.push({ ...ds.trial_flight_voucher_product_addons[0], product_id: long.id });
assert.equal((await checkout({ ...upgrade, addonIds: [addonId], expectedTotalCents: 31500 })).code, 200);
const upgradedGift = captured.checkouts.at(-1);
assert.equal(upgradedGift.session.amount_total, 31500);
assert.equal(upgradedGift.form.get("line_items[0][price_data][unit_amount]"), "30000");
assert.equal(upgradedGift.session.metadata.upgrade_from_product_id, product.id);
assert.equal(upgradedGift.session.metadata.product_id, long.id);
assert.equal((await signedEvent(upgradedGift)).code, 200);
assert.equal(vouchers.length, beforeOffers.vouchers + 1);
const paidUpgrade = vouchers.at(-1);
assert.equal(paidUpgrade.product_id, long.id);
assert.equal(paidUpgrade.payment_amount, 315);
assert.equal(paidUpgrade.selected_addons[0].id, addonId);
assert.ok(captured.emails.at(-1).htmlContent.includes("60 minutes"));
assert.ok(captured.emails.at(-1).htmlContent.includes("Photo package"));
const giftDetails = await pub({ action: "verify", code: paidUpgrade.code });
assert.equal(giftDetails.json.voucher.product.bookingBlockMinutes, 90);
assert.equal(giftDetails.json.voucher.product.durationMinutes, 60);
assert.equal((await signedEvent(upgradedGift)).json.duplicate, true);

const newDay = new Date(Date.parse(date) + 86400000).toISOString().slice(0,10);
const newTimes = await pub({ action: "book-now-availability", productId: long.id, date: newDay });
const longSlot = newTimes.json.slots[0];
assert.equal(longSlot.instructorId, preferred.id);
assert.equal((Date.parse(longSlot.endTime) - Date.parse(longSlot.startTime))/60000, 90);
// Another booking in the last 15 minutes rules out the longer flight.
bookings.push({ status:"confirmed", instructor_id:preferred.id,
  start_time:new Date(Date.parse(longSlot.startTime) + 75 * 60000).toISOString(), end_time:longSlot.endTime });
const directUpgrade = { ...upgrade, checkoutIntent: "book_now", slot: longSlot };
assert.equal((await checkout(directUpgrade)).code, 409);
bookings.pop();
assert.equal((await checkout(directUpgrade)).code, 200);
const upgradedBuy = captured.checkouts.at(-1);
assert.equal(upgradedBuy.session.amount_total, 30000);
assert.equal(vouchers.at(-1).held_end_time, longSlot.endTime);
const beforeBuy = bookings.length;
assert.equal((await signedEvent(upgradedBuy)).code, 200);
assert.equal(bookings.length, beforeBuy + 1);
assert.equal(bookings.at(-1).instructor_id, preferred.id);
assert.equal(bookings.at(-1).end_time, longSlot.endTime);
assert.equal(bookings.at(-1).trial_flight_voucher_id, vouchers.at(-1).id);
console.log("PASS upgrade availability, changed prices, one upgraded gift plus extras, delivery, 90-minute checkout and booking");
// A member of staff took payment separately and the old Stripe link
// timed out. Do not issue another voucher or prompt Stripe to keep retrying.
assert.equal((await checkout({})).code, 200);
const manualLink = captured.checkouts.at(-1);
const manual = vouchers.at(-1);
Object.assign(manual, { status: "redeemed", payment_status: "paid", payment_source: "manual", is_test_mode: true });
const manualBefore = structuredClone(manual);
const messages = captured.emails.length;
for (const type of ["checkout.session.expired", "checkout.session.async_payment_failed"]) {
  assert.equal((await signedEvent(manualLink, "unpaid", type, type)).json.ignored, true);
  assert.equal((await signedEvent(manualLink, "unpaid", type, type)).json.duplicate, true);
  const wrong = { ...manualLink, session: { ...manualLink.session, amount_total: 1 } };
  assert.equal((await signedEvent(wrong, "unpaid", "bad" + type, type)).code, 409);
}
assert.equal((await signedEvent(manualLink, "paid", "doublePayment")).code, 409);
assert.equal((await pub({action:"checkout-status", sessionId:manualLink.id})).json.checkout.code, null);
assert.deepEqual(manual, manualBefore);
assert.equal(captured.emails.length, messages);
console.log("PASS old unpaid links after manual settlement, without suppressing a second payment");

// Exercise test-mode return and webhook with direct-live secrets also set.
Object.assign(stripe, { stripe_mode: "test", livemode: false, scope: "read_write" });
const sandbox = await checkout({ sendToRecipient:true, recipientEmail:"student@example.test" });
assert.equal(sandbox.code, 200, JSON.stringify(sandbox.json));
assert.equal(sandbox.json.isTestMode, true);
const testGift = captured.checkouts.at(-1);
const testOrder = vouchers.at(-1);
assert.equal(testGift.form.get("metadata[test_mode]"), "true");
assert.equal(testGift.form.has("metadata[voucher_code]"), false);
assert.equal(testGift.form.has("metadata[recipient_email]"), false);
assert.equal(testGift.session.amount_total, 25000);
const checkReturn = async () => (await pub({ action:"checkout-status", sessionId:testGift.id })).json.checkout;
for (const patch of [
  { payment_status: "unpaid", status: "open" },
  { livemode: true },
  { amount_total: 1 },
  { currency: "usd" },
  { metadata: { ...testGift.session.metadata, product_id: "other" } },
  { metadata: { ...testGift.session.metadata, test_mode: "false" } },
]) {
  lookupOverride = patch;
  const waiting = await checkReturn();
  assert.equal(waiting.code, null);
  assert.equal(waiting.emailTo, null);
  assert.equal(testOrder.payment_status, "pending");
  assert.equal(captured.emails.length, messages);
  if (patch.payment_status !== "unpaid") {
    assert.equal((await signedEvent({ ...testGift, session:{ ...testGift.session,...patch } }, "paid", "bad")).code, 409);
  }
}
lookupOverride = undefined;
assert.equal((await signedEvent(testGift, "unpaid", "delayed")).json.pending, true);
assert.equal(captured.emails.length, messages);
assert.equal((await signedEvent(testGift, "paid", "success", "checkout.session.async_payment_succeeded")).code, 200);
assert.equal((await checkReturn()).code, testOrder.code);
assert.equal(testOrder.stripe_mode, "test");
assert.equal(captured.emails.length, messages+1);
assert.equal(captured.emails.at(-1).to[0].email, "student@example.test");
assert.match(captured.emails.at(-1).subject, /^\[TEST\]/);
assert.ok(captured.emails.at(-1).htmlContent.includes(testOrder.code));
// Checkout can be complete while a delayed payment later fails. Reopening
// the return page must not change a known failure back to pending.
assert.equal((await checkout({})).code, 200);
const declined = captured.checkouts.at(-1);
assert.equal((await signedEvent(declined, "unpaid", "failed", "checkout.session.async_payment_failed")).json.failed, true);
lookupOverride = { payment_status:"unpaid" };
const failed = (await pub({ action:"checkout-status", sessionId:declined.id })).json.checkout;
assert.equal(failed.paymentStatus, "failed");
assert.equal(failed.code, null);
assert.equal((await signedEvent(declined, "unpaid", "outOfOrder")).json.ignored, true);
assert.equal(vouchers.at(-1).payment_status, "failed");
assert.equal(captured.emails.length, messages+1);
console.log("PASS Stripe sandbox pricing, order identity, unpaid privacy, delayed success and one labelled voucher");
console.log("All test transactions and emails were local fixtures. Runtime network access was disabled.");
