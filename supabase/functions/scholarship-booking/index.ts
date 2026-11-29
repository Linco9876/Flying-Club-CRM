import { processScholarshipResends } from './resendEmails.ts';
import { scholarshipTags, recordScholarshipResponse, syncScholarshipEmailActivity } from './emailActivity.ts';
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { authenticateAal2AdminOrWorker, corsHeadersForRequest, isAllowedBrowserOrigin } from "../_shared/edgeSecurity.ts";
import { brandPortalEmailHtml } from "../_shared/emailBranding.ts";
import { buildScholarshipEmail } from "../_shared/scholarshipEmail.ts";
import { isJourneyAction, handleJourney } from "./journey.ts";

import { processStageEmails } from './stageEmails.ts';

const adminActions = new Set(['admin', 'settings', 'save-slot', 'delete-slot', 'cancel', 'reschedule', 'retry-email', 'create-round', 'add-day', 'calendar-edit', 'calendar-cancel']);
const equalSecret = (a: string, b: string) => {
  if (!a || a.length !== b.length) return false;
  let result = 0; for (let i = 0; i < a.length; i++) result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return result === 0;
};
Deno.serve(async (req: Request) => {
  const headers = { ...corsHeadersForRequest(req), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { headers, status });
  if (req.method === 'OPTIONS') return new Response(null, { headers });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!isAllowedBrowserOrigin(req)) return json({ error: 'Origin not allowed' }, 403);
  try {
    const raw = await req.text();
    if (raw.length > 200_000) return json({ error: 'Request too large' }, 413);
    let body; try { body = JSON.parse(raw); } catch { return json({ error: 'Invalid request' }, 400); }
    const action = body?.action;
    const url = Deno.env.get('SUPABASE_URL')!;
    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });
    if (isJourneyAction(action)) return handleJourney(req, admin, action, body.payload || {}, headers);
    if (action === 'book') return json({ error: 'Open your scholarship candidate page to book your interview.' }, 403);
    if (action === 'process-email') {
      if (!equalSecret(Deno.env.get('PUSH_WORKER_SECRET') || '', req.headers.get('X-Push-Worker-Secret') || '')) return json({ error: 'Unauthorised' }, 401);
      const { data: deliveries, error } = await admin.rpc('claim_scholarship_emails');
      if (error) throw error;
      for (const delivery of deliveries || []) {
        try {
          const { data: registration, error: registrationError } = await admin.from('scholarship_registrations').select('status,slot:scholarship_slots(start_time)').eq('id', delivery.registration_id).single();
          if (registrationError) throw registrationError;
          const expectedStatus = delivery.payload.kind === 'cancelled' ? 'cancelled' : 'confirmed';
          const currentSlot = Array.isArray(registration.slot) ? registration.slot[0] : registration.slot;
          if (registration.status !== expectedStatus || new Date(currentSlot?.start_time).getTime() !== new Date(delivery.payload.start_time).getTime()) {
            await admin.from('scholarship_email_deliveries').update({ status: 'cancelled', last_error: 'Superseded by an interview update' }).eq('id', delivery.id);
            continue;
          }
          const email = buildScholarshipEmail(delivery.payload);
          const response = await fetch('https://api.brevo.com/v3/smtp/email', {
            method: 'POST', signal: AbortSignal.timeout(15_000),
            headers: { 'api-key': Deno.env.get('BREVO_API_KEY') || '', 'Content-Type': 'application/json' },
            body: JSON.stringify({
              sender: { email: Deno.env.get('BREVO_SENDER_EMAIL') || 'no-reply@bendigoflyingclub.com.au', name: 'Bendigo Flying Club' },
              to: [{ email: delivery.payload.email, name: delivery.payload.name }],
              replyTo: { email: delivery.payload.contact_email, name: 'Bendigo Flying Club' },
              subject: email.subject, htmlContent: await brandPortalEmailHtml(email.html), textContent: email.text,
              headers: { idempotencyKey: delivery.id }, tags: scholarshipTags(delivery.id),
            }),
          });
          await recordScholarshipResponse(admin,delivery.id,response);
          const { error: saved } = await admin.from('scholarship_email_deliveries').update({ status: 'sent', sent_at: new Date().toISOString(), last_error: null }).eq('id', delivery.id);
          if (saved) throw saved;
        } catch (error) {
          console.error('Scholarship email delivery failed', delivery.id, error);
          await admin.from('scholarship_email_deliveries').update({ status: delivery.attempts >= 8 ? 'failed' : 'pending', last_error: 'Confirmation email delivery failed. Automatic retries are enabled.', next_attempt_at: new Date(Date.now() + Math.min(60, 2 ** delivery.attempts) * 60_000).toISOString() }).eq('id', delivery.id);
        }
      }
      await processScholarshipResends(admin);
      await processStageEmails(admin);
      await syncScholarshipEmailActivity(admin);
      return json({ ok: true });
    }
    if (adminActions.has(action)) {
      const auth = await authenticateAal2AdminOrWorker({ req, supabaseUrl: url, anonKey: Deno.env.get('SUPABASE_ANON_KEY')!, adminClient: admin, mfaPurpose: 'scholarship administration' });
      if (!auth.ok) return json({ error: auth.error }, auth.status);
    } else if (action !== 'public') return json({ error: 'Unknown action' }, 400);
    const { data, error } = await admin.rpc('scholarship_action', { p_action: action, p_payload: body.payload || {} });
    if (error) {
      console.error('Scholarship action failed', action, error.code, error.message);
      // Business-rule errors contain actionable booking messages; never return SQL details or account identifiers.
      const message = error.code === 'P0001' && !error.message.startsWith('DUTY_OVERRIDE_REQUIRED|') ? error.message :
        (adminActions.has(action) ? 'Unable to save. Check the selected time, resources and required fields.' : 'This interview could not be confirmed. Please choose another time or contact the club.');
      return json({ error: message }, 400);
    }
    return json(data);
  } catch (error) {
    console.error('Scholarship endpoint failed', error);
    return json({ error: 'Unable to process this request. Please try again shortly.' }, 500);
  }
});
