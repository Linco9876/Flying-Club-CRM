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
