// Only an issued, live Stripe purchase may be forwarded to the public analytics bridge.
export function voucherPurchase(voucher: Record<string, unknown>, sessionId: string) {
  const cents = Math.round(Number(voucher.payment_amount) * 100);
  if (voucher.payment_status !== "paid" || voucher.payment_source !== "stripe" ||
      !["issued", "booked", "redeemed"].includes(String(voucher.status)) ||
      !sessionId.startsWith("cs_live_") || voucher.stripe_mode !== "live" ||
      voucher.is_test_mode !== false || voucher.payment_currency !== "AUD" ||
      !Number.isSafeInteger(cents) || cents <= 0 || typeof voucher.id !== "string" ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(voucher.id)) return null;
  return { id: "voucher-" + voucher.id, category: "voucher", cents };
}
