import { assertEquals, assertThrows } from 'jsr:@std/assert';
import { visitorInvoiceCanAcceptPayment, visitorFlightReference, visitorInvoiceEmail, visitorPaymentMatchesCheckout } from './visitorFlightInvoice.ts';

Deno.test('visitor reference keeps the name and aircraft without copying contact details', () => {
  assertEquals(visitorFlightReference('  Ann-Marie   Smith ', '24-4852'), 'Visitor · Ann-Marie Smith · 24-4852');
  assertThrows(() => visitorFlightReference(' ', '24-4852'), Error, 'full name');
  assertEquals(visitorInvoiceEmail('  booking@example.org '), 'booking@example.org');
  assertEquals(visitorInvoiceEmail('placeholder@bfc.invalid'), null);
});

Deno.test('visitor checkout verifies live mode, flight, invoice, session and full amount', () => {
  const record = { id: 'stored-payment', stripe_mode: 'live', is_test_mode: false, visitor_flight_log_id: 'flight-1',
    xero_invoice_id: 'invoice-1', xero_contact_id: 'shared-contact', xero_invoice_number: 'INV-100',
    stripe_checkout_session_id: 'checkout-1', currency: 'AUD', amount: 345 };
  const session = { client_reference_id: record.id, amount_total: 34500, currency: 'aud',
    metadata: { payment_record_id: record.id, visitor_flight_log_id: record.visitor_flight_log_id,
      xero_invoice_id: record.xero_invoice_id, xero_contact_id: record.xero_contact_id,
      xero_invoice_number: record.xero_invoice_number } };
  assertEquals(visitorPaymentMatchesCheckout(record, session, 'checkout-1', true), true);
  assertEquals(visitorPaymentMatchesCheckout(record, session, 'checkout-1', false), false);
  assertEquals(visitorPaymentMatchesCheckout(record, session, 'checkout-2', true), false);
  assertEquals(visitorPaymentMatchesCheckout(record, { ...session, amount_total: 20000 }, 'checkout-1', true), false);
  assertEquals(visitorPaymentMatchesCheckout(record, {
    ...session, metadata: { ...session.metadata, xero_invoice_id: 'other-invoice' },
  }, 'checkout-1', true), false);
});

Deno.test('visitor payments require reconciliation when the reviewed invoice changes or has been replaced', () => {
  const record = { xero_tenant_id: 'tenant', xero_invoice_id: 'invoice-1', xero_contact_id: 'shared-contact',
    xero_invoice_number: 'INV-1', currency: 'AUD', amount: 345 };
  const quote = { tenantId: 'tenant', visitorReference: 'Visitor · Example Visitor · VH-BIU', contactId: 'shared-contact',
    mode: 'payg', totalCents: 34500 };
  const review = { status: 'invoiced', xero_invoice_number: 'INV-1', quote };
  const invoice = { InvoiceID: 'invoice-1', Contact: { ContactID: 'shared-contact' }, Type: 'ACCREC', CurrencyCode: 'AUD',
    Status: 'AUTHORISED', InvoiceNumber: 'INV-1', Reference: quote.visitorReference, Total: 345, AmountDue: 345 };
  assertEquals(visitorInvoiceCanAcceptPayment(record, review, invoice, 'tenant'), true);
  assertEquals(visitorInvoiceCanAcceptPayment(record, review, { ...invoice, InvoiceNumber: 'INV-2' }, 'tenant'), false);
  assertEquals(visitorInvoiceCanAcceptPayment(record, review, { ...invoice, AmountDue: 0 }, 'tenant'), false);
  assertEquals(visitorInvoiceCanAcceptPayment(record, null, invoice, 'tenant'), false);
  assertEquals(visitorInvoiceCanAcceptPayment(record, review, null, 'tenant'), false);
});
