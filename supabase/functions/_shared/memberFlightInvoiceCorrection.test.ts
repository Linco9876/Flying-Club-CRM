import { assertEquals } from 'jsr:@std/assert';
import { memberFlightInvoiceCorrection } from './memberFlightInvoiceCorrection.ts';

const invoice = { invoiceId: 'invoice-fixture', status: 'PAID', currency: 'AUD', total: 292.50 };
const adjustment = { id: 'ab45e872-9f07-47ca-856e-bf1915a774fe', kind: 'credit_note', signedAmountCents: -1350 };
const review = { xero_invoice_id: invoice.invoiceId, quote: {
  tenantId: 'club-fixture', contactId: 'pilot-fixture', rootInvoiceTotalCents: 29250, totalCents: 27900,
  reviewedHourlyRates: { soloCents: 29500 }, adjustments: [adjustment], reason: 'Private staff notes',
} };
const show = (record = review, currentInvoice = invoice) =>
  memberFlightInvoiceCorrection(currentInvoice, record, 'club-fixture', 'pilot-fixture');

Deno.test('show the verified net charge and reviewed rate beside the original Xero invoice', () => {
  assertEquals(show(), { total: 279, adjustment: -13.5, soloRate: 295, dualRate: undefined });
  assertEquals(invoice.total, 292.50);
});

Deno.test('an additional invoice increases the adjusted flight charge without altering the original', () => {
  const increased = { ...review, quote: {
    ...review.quote, totalCents: 31500, adjustments: [{ ...adjustment, kind: 'additional_invoice', signedAmountCents: 2250 }],
  } };
  assertEquals(show(increased), { total: 315, adjustment: 22.5, soloRate: 295, dualRate: undefined });
});

Deno.test('do not show incomplete, inconsistent or unrelated corrections', () => {
  for (const patch of [
    { totalCents: 27800 },
    { adjustments: [] },
    { adjustments: [adjustment, adjustment], totalCents: 26550 },
    { adjustments: [{ ...adjustment, kind: 'additional_invoice' }] },
    { contactId: 'other-pilot' },
    { tenantId: 'other-organisation' },
  ]) assertEquals(show({ ...review, quote: { ...review.quote, ...patch } }), undefined);
  assertEquals(show(review, { ...invoice, status: 'VOIDED' }), undefined);
  assertEquals(show(review, { ...invoice, total: 310 }), undefined);
  assertEquals(show(review, { ...invoice, invoiceId: 'different-invoice' }), undefined);
});
