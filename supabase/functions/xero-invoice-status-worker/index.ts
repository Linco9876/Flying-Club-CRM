import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { timingSafeEqual } from '../_shared/edgeSecurity.ts';

Deno.serve(async request => {
  if (request.method !== 'POST') return new Response('POST required', { status: 405 });

  const scheduledSecret = Deno.env.get('PUSH_WORKER_SECRET');
  const suppliedSecret = request.headers.get('X-Push-Worker-Secret');
  if (!scheduledSecret || !suppliedSecret || !timingSafeEqual(scheduledSecret, suppliedSecret)) {
    return new Response('Scheduler authentication required', { status: 401 });
  }

  const url = Deno.env.get('SUPABASE_URL');
  const integrationSecret = Deno.env.get('INTEGRATION_WORKER_SECRET');
  if (!url || !integrationSecret) return new Response('Invoice status worker is not configured', { status: 503 });

  // This route can only refresh existing invoices. Ignore any action or IDs supplied by the caller.
  return await fetch(`${url}/functions/v1/xero-sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Integration-Worker-Secret': integrationSecret },
    body: JSON.stringify({ action: 'refresh-flight-invoice-statuses' }),
  });
});
