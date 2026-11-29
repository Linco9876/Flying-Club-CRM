import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeadersForRequest, isAllowedBrowserOrigin } from "../_shared/edgeSecurity.ts";
import { renderTrainingRecordAcknowledgementEmail } from "../_shared/trainingRecordAcknowledgementEmail.ts";
import { brandPortalEmailHtml } from "../_shared/emailBranding.ts";

Deno.serve(async (req: Request) => {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeadersForRequest(req), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  if (req.method === 'OPTIONS') return json({});
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!isAllowedBrowserOrigin(req)) return json({ error: 'Origin not allowed' }, 403);
  const url = Deno.env.get('SUPABASE_URL')!;
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });
  let deliveryId: string | undefined;
  try {
    const workerSecret = Deno.env.get('PUSH_WORKER_SECRET');
    const suppliedSecret = req.headers.get('X-Push-Worker-Secret');
    const worker = Boolean(workerSecret && suppliedSecret && workerSecret === suppliedSecret);
    if (!worker) {
      const authorization = req.headers.get('Authorization') || '';
      const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authorization } } });
      const { data: { user }, error } = await caller.auth.getUser();
      if (error || !user) return json({ error: 'Authentication required' }, 401);
      // Decode only after the authentication service has verified this token.
      const payload = authorization.replace(/^Bearer\s+/i, '').split('.')[1];
      const claims = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
      if (claims.aal !== 'aal2') return json({ error: 'Staff MFA is required' }, 403);
      const [{ data: profile, error: profileError }, { data: roles, error: rolesError }] = await Promise.all([
        admin.from('users').select('role,is_active').eq('id', user.id).single(),
        admin.from('user_roles').select('role').eq('user_id', user.id),
      ]);
      if (profileError || rolesError) throw profileError || rolesError;
      if (!profile?.is_active || ![profile.role, ...(roles || []).map(r => r.role)].some(role => ['admin', 'cfi', 'senior_instructor', 'instructor'].includes(role))) return json({ error: 'Staff access required' }, 403);
    }
    const { reviewRecordId } = await req.json();
    if (typeof reviewRecordId !== 'string' || !/^[0-9a-f-]{36}$/i.test(reviewRecordId)) return json({ error: 'A valid review record is required' }, 400);
    const { data: record, error: recordError } = await admin.from('instructor_compliance_records').select('id,candidate_id:candidate_instructor_id,reviewer_user_id:examiner_cfi_id,review_date:check_date,check_type').eq('id', reviewRecordId).single();
    if (recordError) throw recordError;
    const { data: candidate, error: candidateError } = await admin.from('users').select('name,email').eq('id', record.candidate_id).single();
    if (candidateError) throw candidateError;
    if (!candidate.email) return json({ error: 'The candidate has no email address' }, 409);
    const apiKey = Deno.env.get('BREVO_API_KEY');
    if (!apiKey) return json({ error: 'Email delivery is not configured' }, 503);
    const rawToken = Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('');
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rawToken))), b => b.toString(16).padStart(2, '0')).join('');
    const { data: claim, error: claimError } = await admin.rpc('prepare_instructor_acknowledgement', { p_review_id: record.id, p_token_hash: hash });
    if (claimError) throw claimError;
    if (claim.skipped || claim.duplicateSuppressed) {
      const { data: delivered } = await admin.from('instructor_acknowledgement_tokens').select('id').eq('review_record_id',record.id).is('superseded_at',null).not('sent_at','is',null).limit(1);
      if (delivered?.length) await admin.from('instructor_acknowledgement_outbox').update({sent_at:new Date().toISOString()}).eq('record_id',record.id);
      return json(claim);
    }
    deliveryId = claim.id;
    let reviewerName = 'Your reviewer';
    if (record.reviewer_user_id) {
      const { data, error } = await admin.from('users').select('name').eq('id', record.reviewer_user_id).single();
      if (error) throw error;
      reviewerName = data.name;
    }
    const site = (Deno.env.get('SITE_URL') || 'https://portal.bendigoflyingclub.com.au').replace(/\/$/, '');
    const message = renderTrainingRecordAcknowledgementEmail({
      studentName: candidate.name, instructorName: reviewerName, courseTitle: 'Instructor reviews',
      lessonTitle: record.check_type === 'renewal' ? 'RAAus Instructor Rating Renewal' : 'Instructor Standards & Proficiency', lessonDate: record.review_date,
      acknowledgementUrl: `${site}/instructor-acknowledgement?token=${rawToken}`, recordKind: 'review',
    });
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST', signal: AbortSignal.timeout(15000),
      headers: { 'api-key': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sender: { email: Deno.env.get('BREVO_SENDER_EMAIL') || 'no-reply@bendigoflyingclub.com.au', name: 'Bendigo Flying Club' },
        to: [{ email: candidate.email, name: candidate.name }], subject: message.subject,
        htmlContent: await brandPortalEmailHtml(message.html), textContent: message.text, headers: { idempotencyKey: deliveryId } }),
    });
    if (!response.ok) throw new Error(`Email delivery failed (${response.status})`);
    const { error: sentError } = await admin.from('instructor_acknowledgement_tokens').update({ sent_at: new Date().toISOString(), send_error: null }).eq('id', deliveryId!);
    if (sentError) throw sentError;
    const { error: queueError } = await admin.from('instructor_acknowledgement_outbox').update({ sent_at: new Date().toISOString() }).eq('record_id', record.id);
    if (queueError) throw queueError;
    return json({ emailSent: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Acknowledgement email could not be sent';
    if (deliveryId) await admin.from('instructor_acknowledgement_tokens').update({ send_error: message }).eq('id', deliveryId);
    console.error('Review acknowledgement email failed:', message);
    return json({ error: message }, 500);
  }
});
