export const reusableFlightCheckout = (session: any, expected: { flightId: string; mode: "test" | "live"; maximumCents: number }) => {
  if (session.metadata?.flight_log_id !== expected.flightId || session.livemode !== (expected.mode === "live")) {
    throw new Error("Existing payment link belongs to a different flight or Stripe mode. Administrator review is required.");
  }
  if (session.status === "complete") throw new Error("The payment link has completed. Wait for payment confirmation before trying again.");
  if (session.status === "expired") return null;
  if (session.status !== "open" || !session.url) throw new Error("Could not confirm the existing payment link. Administrator review is required.");
  if (session.currency !== "aud" || !Number.isSafeInteger(session.amount_total) || session.amount_total <= 0 || session.amount_total > expected.maximumCents) {
    throw new Error("The existing link no longer matches the outstanding charge. Expire it in Stripe before creating a replacement.");
  }
  return { checkoutUrl: session.url, sessionId: session.id, emailSent: false, reused: true };
};
