import { assertEquals } from 'jsr:@std/assert';
import { trialVoucherSlotMinutes, voucherExpired, voucherExpiryLabel } from './trialVoucherTerms.ts';

Deno.test('booking lengths include briefing and keep custom products working', () => {
  assertEquals([20, 40, 60, 30].map(trialVoucherSlotMinutes), [45, 75, 90, 60]);
});

Deno.test('Bendigo booking cut-off includes the whole expiry date and rejects a late request before the sweep', () => {
  const end = '2029-12-29T12:59:59.999Z';
  assertEquals(voucherExpiryLabel(end), '29 December 2029');
  assertEquals(voucherExpired({ expires_at: end }, Date.parse(end)), false);
  assertEquals(voucherExpired({ expires_at: end }, Date.parse(end) + 1), true);
  assertEquals(voucherExpired({ status: 'expired' }), true);
});
