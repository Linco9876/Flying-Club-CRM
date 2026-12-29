// Keep decisions and support references visible without showing deployment instructions.
const providerDetail = /\b(?:supabase|webhooks?|signing secret|api keys?|client (?:id|secret)|oauth|redirect (?:uri|url)|callback url|stripe workbench|restricted (?:live )?key|server[- ]side|environment variable|edge functions?|github actions|encryption key|secret key|internal email secret|token encryption)\b|\/functions\/v1\//i;
const serviceDetail = /\b(?:schema cache|migrations?|service role|row.level security|postgrest|sqlstate|failed to load module script|invalid input syntax for type)\b|(?:column|relation|function) .+ does not exist|permission denied for (?:table|schema|function)|(?:credentials?|service configuration) (?:is |are )?(?:missing|invalid|not configured)|missing .{0,30}credentials?/i;
const configurationValue = /\b(?:[a-z0-9]+_(?:[a-z0-9]+_)*(?:key|secret|token|url|client_id)|(?:sk|rk|pk)_(?:live|test)_[a-z0-9]+|whsec_[a-z0-9]+)\b/i;

export function portalMessage(message: unknown, fallback: string) {
  if (typeof message !== 'string') return fallback;
  const value = message.trim();
  if (!value) return fallback;
  const reference = value.match(/\bReference: [0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/i);
  const withReference = (text: string) => reference ? `${text} ${reference[0]}` : text;
  if (/failed to send a request to the edge function|failed to fetch|networkerror|network request failed/i.test(value)) {
    return withReference('The portal could not confirm the result. Check your connection and refresh before trying again.');
  }
  if (/payment succeeded, but voucher email/i.test(value)) {
    return withReference('Payment received. Contact the club for help with the voucher email. Do not pay again.');
  }
  if (/read-only setup: billing and payment actions are disabled/i.test(value)) {
    return withReference('Billing and payments are paused.');
  }
  if (providerDetail.test(value) || serviceDetail.test(value) || configurationValue.test(value)) {
    return withReference(fallback);
  }
  return value;
}
