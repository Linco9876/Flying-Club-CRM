import { ManualFlightReviewError, cleanFlightText as clean, flightMoneyCents, validFlightUuid } from './manualFlightInvoiceQuote.ts';

export const visitorFlightContactName = 'BFC Visitor Flights';

export function visitorFlightReference(name: unknown, registration: string) {
  const visitor = clean(name).replace(/\s+/g, ' ');
  if (!visitor) throw new ManualFlightReviewError('Add the visitor’s full name to the booking before approving this invoice.');
  const reference = ['Visitor', visitor, registration].join(' · ');
  if (reference.length > 255) throw new ManualFlightReviewError('Shorten the visitor name on the booking to fit the Xero reference.');
  return reference;
}

export function isVisitorFlightContact(contact: any) {
  return clean(contact?.Name).toLowerCase() === visitorFlightContactName.toLowerCase();
}

export function hasVisitorContactRecipients(contact: any) {
  return Boolean(clean(contact?.EmailAddress) || (contact?.ContactPersons ?? []).some((person: any) =>
    person.IncludeInEmails && clean(person.EmailAddress)));
}

export async function getVisitorFlightContact(request: (args: { path: string }) => Promise<any>) {
  const where = encodeURIComponent(`Name=="${visitorFlightContactName}"`);
  const result = await request({ path: `Contacts?where=${where}` });
  const contacts = (result?.Contacts ?? []).filter(isVisitorFlightContact);
  const contact = contacts.length === 1 ? contacts[0] : null;
  if (!validFlightUuid(contact?.ContactID) || contact.ContactStatus !== 'ACTIVE' || hasVisitorContactRecipients(contact)) {
    throw new ManualFlightReviewError('Set up one active “BFC Visitor Flights” contact in Xero without a billing email or invoice recipients.');
  }
  return contact;
}

export function visitorInvoiceEmail(value: unknown) {
  const email = clean(value);
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && !email.toLowerCase().endsWith('.invalid') ? email : null;
}

export function verifyVisitorInvoiceReference(invoice: any, quote: { visitorReference?: string }) {
  if (quote.visitorReference && clean(invoice?.Reference) !== quote.visitorReference) {
    throw new ManualFlightReviewError('The Xero invoice reference must identify this visitor and aircraft.');
  }
}

export function visitorPaymentMatchesCheckout(record: any, session: any, sessionId: string, live: boolean) {
  const metadata = session?.metadata;
  return live && record.stripe_mode === 'live' && record.is_test_mode === false &&
    metadata?.visitor_flight_log_id === record.visitor_flight_log_id &&
    metadata?.payment_record_id === record.id && session.client_reference_id === record.id &&
    metadata?.xero_invoice_id === record.xero_invoice_id && metadata?.xero_contact_id === record.xero_contact_id &&
    metadata?.xero_invoice_number === record.xero_invoice_number &&
    Boolean(sessionId && (!record.stripe_checkout_session_id || sessionId === record.stripe_checkout_session_id)) &&
    String(session.currency).toUpperCase() === record.currency &&
    session.amount_total === Math.round(Number(record.amount) * 100);
}

export function visitorInvoiceCanAcceptPayment(record: any, review: any, invoice: any, tenantId: string) {
  const quote = review?.quote;
  return record.xero_tenant_id === tenantId && quote?.tenantId === tenantId &&
    Boolean(quote?.visitorReference) && quote.contactId === record.xero_contact_id && quote.mode === 'payg' &&
    review.status === 'invoiced' && !quote.adjustments?.length &&
    invoice?.InvoiceID === record.xero_invoice_id && invoice.Contact?.ContactID === record.xero_contact_id &&
    invoice.Type === 'ACCREC' && invoice.CurrencyCode === record.currency && invoice.Status === 'AUTHORISED' &&
    invoice.InvoiceNumber === review.xero_invoice_number && invoice.InvoiceNumber === record.xero_invoice_number &&
    invoice.Reference === quote.visitorReference && flightMoneyCents(invoice.Total) === quote.totalCents &&
    flightMoneyCents(invoice.AmountDue) === flightMoneyCents(record.amount);
}
