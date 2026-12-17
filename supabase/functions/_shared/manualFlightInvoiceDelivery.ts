import { brandPortalEmailHtml } from './emailBranding.ts';

const escape = (value: string) => value.replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char);

export async function sendFlightInvoicePaymentLink(
  email: string, invoiceNumber: string, checkoutUrl: string, visitor?: { reference: string; amount: number },
) {
  const url = new URL(checkoutUrl);
  if (url.protocol !== 'https:' || url.hostname !== 'checkout.stripe.com') {
    throw new Error('Stripe did not return a verified checkout link.');
  }
  const key = Deno.env.get('BREVO_API_KEY');
  if (!key) throw new Error('Portal email is unavailable.');
  const subject = `Bendigo Flying Club invoice ${invoiceNumber}`;
  const amount = visitor ? new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' }).format(visitor.amount) : '';
  const message = visitor ? `${invoiceNumber} · ${visitor.reference} · ${amount} due.` : 'Your flight invoice is ready.';
  const html = `<p>${escape(message)}</p><p><a href="${escape(url.href)}">Pay invoice by card</a></p>`;
  const result = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': key, 'content-type': 'application/json' },
    body: JSON.stringify({
      sender: { email: Deno.env.get('BREVO_SENDER_EMAIL') || 'noreply@bendigoflyingclub.com.au', name: 'Bendigo Flying Club' },
      to: [{ email }],
      subject,
      htmlContent: await brandPortalEmailHtml(html),
      textContent: `${message} Pay by card: ${url.href}`,
    }),
  });
  if (!result.ok) throw new Error('Email delivery needs review before sending another payment link.');
}
