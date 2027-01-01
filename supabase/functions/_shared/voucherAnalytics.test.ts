import { voucherPurchase } from "./voucherAnalytics.ts";

const sale = {
  id: "00000000-0000-4000-8000-000000000001", status: "issued",
  payment_status: "paid", payment_source: "stripe", payment_currency: "AUD",
  payment_amount: "180.25", stripe_mode: "live", is_test_mode: false,
  code: "TEST-ONLY", purchaser_email: "nobody@example.test"
};

Deno.test("purchase includes only the stable reference, category and actual cents", () => {
  for (const status of ["issued", "booked", "redeemed"]) {
    const event = voucherPurchase({ ...sale, status }, "cs_live_fixture");
    if (JSON.stringify(event) !== JSON.stringify({
      id: "voucher-" + sale.id, category: "voucher", cents: 18025,
    })) throw new Error("Incorrect purchase data");
  }
});

Deno.test("never report sandbox, unsettled, unissued or invalid payments", () => {
  for (const change of [
    { payment_status: "pending" }, { payment_status: "failed" }, { payment_status: "refunded" },
    { status: "draft" }, { status: "cancelled" }, { stripe_mode: "test" }, { is_test_mode: true },
    { is_test_mode: null }, { payment_currency: "USD" }, { payment_source: "manual" },
    { payment_amount: 0 }, { payment_amount: -5 }, { payment_amount: null }, { id: "invalid" },
  ]) {
    if (voucherPurchase({ ...sale, ...change }, "cs_live_fixture")) throw new Error("Excluded order counted");
  }
  if (voucherPurchase(sale, "cs_test_fixture")) throw new Error("Test session counted");
});
