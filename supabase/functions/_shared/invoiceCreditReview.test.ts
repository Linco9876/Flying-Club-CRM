import { assertEquals, assertThrows } from 'jsr:@std/assert';
import { invoiceCreditBalance, reviewedCreditAmount } from './invoiceCreditReview.ts';

Deno.test('reviewed credit only spends the selected amount against the exact reviewed balance', () => {
  const input = { expectedCents: 12000, amountCents: 9000, creditNoteCents: 5000 };
  assertEquals(reviewedCreditAmount(input, 12000), { amountCents: 9000, creditNoteCents: 5000 });
  assertThrows(() => reviewedCreditAmount(input, 11000), Error, 'balance changed');
  assertThrows(() => reviewedCreditAmount(input, 12000, true), Error, 'full balance');
  assertThrows(() => reviewedCreditAmount({ ...input, creditNoteCents: 10000 }, 12000), Error, 'current invoice balance');
  assertThrows(() => reviewedCreditAmount({ ...input, amountCents: -1 }, 12000), Error, 'current invoice balance');
  assertEquals(reviewedCreditAmount({ ...input, amountCents: 12000 }, 12000, true),
    { amountCents: 12000, creditNoteCents: 5000 });
  assertEquals(invoiceCreditBalance([
    { amount: 100.24, kind: 'overpayment' }, { amount: 10.03, kind: 'prepayment' }, { amount: 50.95, kind: 'credit_note' },
  ]), { prepaidCents: 11027, noteCents: 5095 });
});
