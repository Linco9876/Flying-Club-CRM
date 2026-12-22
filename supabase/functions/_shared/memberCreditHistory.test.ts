import { assertEquals } from 'jsr:@std/assert';
import { memberCreditHistory } from './memberCreditHistory.ts';

const base = { Contact: { ContactID: 'member' }, Status: 'AUTHORISED', CurrencyCode: 'AUD' };
const overpayment = {
  ...base, Type: 'RECEIVE-OVERPAYMENT', OverpaymentID: 'overpayment', Date: '/Date(1797465600000+0000)/',
  Total: 1000, RemainingCredit: 0, Status: 'PAID', Reference: 'Internal bank description',
  Allocations: [
    { AllocationID: 'allocation-a', Amount: 240, Date: '2026-12-17', Invoice: { InvoiceID: 'own-invoice' } },
    { AllocationID: 'allocation-b', Amount: 760, Date: '2026-12-20', Invoice: { InvoiceID: 'unlisted-invoice', InvoiceNumber: 'PRIVATE' } },
    { AllocationID: 'removed', Amount: 10, Date: '2026-12-19', IsDeleted: true },
  ],
};
const invoices = [{ invoiceId: 'own-invoice', invoiceNumber: 'INV-123' }];

Deno.test('fully applied funds retain their original amount, dates and safe per-invoice allocations', () => {
  const [entry] = memberCreditHistory([overpayment, overpayment], 'member', invoices);
  assertEquals(entry, {
    id: 'overpayment', kind: 'overpayment', date: '2026-12-17', total: 1000, remaining: 0, currency: 'AUD',
    allocations: [
      { id: 'allocation-b', amount: 760, date: '2026-12-20', invoiceNumber: '' },
      { id: 'allocation-a', amount: 240, date: '2026-12-17', invoiceNumber: 'INV-123' },
    ],
  });
  assertEquals(memberCreditHistory([overpayment, overpayment], 'member', invoices).length, 1);
});

Deno.test('prepayments and credit notes retain separate types, are sorted by issue date and preserve remaining credit', () => {
  const prepaid = { ...base, PrepaymentID: 'prepayment', Type: 'ARPREPAYMENT', Total: 1000,
    RemainingCredit: 700, DateString: '2026-12-21' };
  const note = { ...base, CreditNoteID: 'scholarship', Type: 'ACCRECCREDIT', Total: 4000,
    RemainingCredit: 3750, Date: '2026-12-22', Allocations: [{ Amount: 250, Invoice: { InvoiceID: 'own-invoice' } }] };
  assertEquals(memberCreditHistory([prepaid, note], 'member', invoices).map(({ kind, total, remaining }) => [kind, total, remaining]), [
    ['credit_note', 4000, 3750], ['prepayment', 1000, 700],
  ]);
});

Deno.test('unrelated, supplier, unissued and incomplete credits are excluded', () => {
  const entries = [
    { ...overpayment, Contact: { ContactID: 'someone-else' } },
    { ...overpayment, Type: 'SPEND-OVERPAYMENT' },
    ...['VOIDED', 'DELETED', 'DRAFT'].map(Status => ({ ...overpayment, Status })),
    { ...overpayment, Total: undefined },
    { ...overpayment, CurrencyCode: 'invalid currency' },
  ];
  assertEquals(memberCreditHistory(entries, 'member', invoices), []);
});
