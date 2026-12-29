// A code now grants access to one booking. Preserve the printed format,
// using one unbiased five-bit index for each of the 32 possible characters.
export function generateVoucherCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const code = Array.from(bytes, byte => alphabet[byte & 31]).join("");
  return `BFC-${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8)}`;
}

// Keep the reservation lengths in private.trial_voucher_slot_minutes in sync.
// Custom products retain their original 30-minute ground allowance.
export function trialVoucherSlotMinutes(flightMinutes: number): number {
  switch (flightMinutes) {
    case 20: return 45;
    case 40: return 75;
    case 60: return 90;
    default: return flightMinutes + 30;
  }
}

export function voucherExpired(voucher: { expires_at?: string | null; status?: string }, now = Date.now()): boolean {
  return voucher.status === 'expired' || Boolean(voucher.expires_at && Date.parse(voucher.expires_at) < now);
}

export const voucherExpiryLabel = (expiry: Date | string) =>
  new Intl.DateTimeFormat('en-AU', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Australia/Melbourne',
  }).format(new Date(expiry));

export const VOUCHER_SELF_BOOKING_MIN_LEAD_DAYS = 2;
export const VOUCHER_SELF_BOOKING_LOOKAHEAD_DAYS = 62;

// Compare Australian calendar dates, including clocks changing over a weekend.
export function voucherCheckoutDateAllowed(start: Date, now = new Date()): boolean {
  const dates = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Melbourne", year: "numeric", month: "2-digit", day: "2-digit" });
  const offset = (Date.parse(dates.format(start)) - Date.parse(dates.format(now))) / 86_400_000;
  return offset >= VOUCHER_SELF_BOOKING_MIN_LEAD_DAYS && offset <= VOUCHER_SELF_BOOKING_LOOKAHEAD_DAYS;
}
