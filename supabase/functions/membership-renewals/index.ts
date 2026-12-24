import { administration, sample } from './administration.ts';
import { memberAction } from './checkout.ts';
import { checkReceipts } from '../_shared/renewalReceipts.ts';
import { campaign } from './campaign.ts';
import { deliveryAllowed, MemberError, releaseReady, requireMember } from '../_shared/renewalPolicy.ts';
import { assertBillingActionsEnabled } from '../_shared/billingActions.ts';
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'npm:@supabase/supabase-js@2';
import {
  authenticateAal2AdminOrWorker,
  corsHeadersForRequest,
  isAllowedBrowserOrigin,
} from '../_shared/edgeSecurity.ts';
import { brandPortalEmailHtml } from '../_shared/emailBranding.ts';

const clean = (v: unknown) => String(v || '').trim();
const check = (result: any) => {
  if (result.error) throw new Error(result.error.message);
  return result.data;
};
const equal = (a: string, b: string) => {
  if (!a || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};

async function deliver(admin: any, row: any, user: any) {
  if (!releaseReady() || !deliveryAllowed() || row.status !== 'queued') return;
  const recipient = row.channel === 'email'
    ? clean(user.email)
    : clean(user.mobile_phone || user.phone).replace(/[\s()-]/g, '').replace(/^0/, '+61');
  const apiKey = clean(Deno.env.get('BREVO_API_KEY'));
  const sender = clean(Deno.env.get('BREVO_SMS_SENDER'));
  if (!recipient || !apiKey || (row.channel === 'sms' && !sender)) {
    check(
      await admin.from('membership_renewal_deliveries').update({
        status: 'failed',
        attempted_at: new Date().toISOString(),
        error: !recipient ? 'Member contact detail is missing' : 'Message provider is not configured',
      }).eq('id', row.id),
    );
    return;
  }
  const claimed = check(
    await admin.from('membership_renewal_deliveries').update({
      status: 'sending',
      attempted_at: new Date().toISOString(),
    }).eq('id', row.id).eq('status', 'queued').select('id').maybeSingle(),
  );
  if (!claimed) return;
  try {
    const payload = row.payload;
    const response = await fetch(
      `https://api.brevo.com/v3/${row.channel === 'email' ? 'smtp/email' : 'transactionalSMS/send'}`,
      {
        method: 'POST',
        headers: { 'api-key': apiKey, 'content-type': 'application/json' },
        body: JSON.stringify(
          row.channel === 'email'
            ? {
              sender: {
                email: clean(Deno.env.get('BREVO_SENDER_EMAIL')) || 'noreply@bendigoflyingclub.com.au',
                name: 'Bendigo Flying Club',
              },
              to: [{ email: recipient }],
              subject: payload.subject,
              htmlContent: await brandPortalEmailHtml(payload.html),
              textContent: payload.text,
            }
            : { sender, recipient, content: payload.sms, type: 'transactional' },
        ),
      },
    );
    const result = await response.json().catch(() => ({}));
    check(
      await admin.from('membership_renewal_deliveries').update(
        response.ok
          ? {
            status: 'sent',
            sent_at: new Date().toISOString(),
            provider_id: String(result.messageId || result.reference || ''),
            error: null,
          }
          : {
            status: 'failed',
            error: clean(result.message) || `Message provider returned ${response.status}`,
          },
      ).eq('id', row.id),
    );
  } catch (error) {
    // An ambiguous network result must not cause duplicate messages on the next run.
    await admin.from('membership_renewal_deliveries').update({
      status: 'unknown',
      error: clean((error as Error).message),
    }).eq('id', row.id);
  }
}

async function queueMessage(admin: any, period: any, user: any, stage: string, channel: string, payload: any) {
  if (!deliveryAllowed() || !releaseReady()) return;
  const key = `${period.key || period.id}:${stage}:${channel}`;
  check(
    await admin.from('membership_renewal_deliveries').upsert({
      dedup_key: key,
      period_id: period.id,
      user_id: user.id,
      stage,
      channel,
      payload,
    }, { onConflict: 'dedup_key', ignoreDuplicates: true }),
  );
  let row = check(await admin.from('membership_renewal_deliveries').select('*').eq('dedup_key', key).single());
  if (row.status === 'failed' && (!row.attempted_at || Date.parse(row.attempted_at) < Date.now() - 3600000)) {
    row = check(
      await admin.from('membership_renewal_deliveries').update({ status: 'queued', payload }).eq('id', row.id)
        .eq('status', 'failed').select('*').maybeSingle(),
    ) || row;
  }
  await deliver(admin, row, user);
}

Deno.serve(async (req) => {
  const headers = corsHeadersForRequest(req);
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...headers, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  if (req.method === 'OPTIONS') return new Response(null, { headers });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!isAllowedBrowserOrigin(req)) return json({ error: 'Origin not allowed' }, 403);
  const url = Deno.env.get('SUPABASE_URL')!;
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  let leased = false;
  try {
    const body = await req.json();
    const worker = equal(
      clean(Deno.env.get('PUSH_WORKER_SECRET')),
      clean(req.headers.get('X-Push-Worker-Secret')),
    );
    if (worker) {
      if (body.action !== 'tick') return json({ error: 'Worker action required' }, 403);
      if (!releaseReady()) return json({ skipped: true });
      leased = check(await admin.rpc('claim_membership_renewal_worker'));
      if (!leased) return json({ skipped: true });
      const settings = check(await admin.from('membership_settings').select('*').single());
      if (deliveryAllowed()) {
        await checkReceipts(admin);
        // Only the legacy preference confirmations are eligible for this drain.
        const confirmations = check(
          await admin.from('membership_renewal_deliveries').select('*').is('period_id', null).neq(
            'stage',
            'cancelled',
          ).eq('status', 'queued').limit(20),
        );
        for (const row of confirmations) {
          const user = check(
            await admin.from('users').select('email,mobile_phone,phone').eq('id', row.user_id).single(),
          );
          await deliver(admin, row, user);
        }
      }
      return json(await campaign(admin, settings, queueMessage));
    }
    if (
      [
        'offer',
        'visit',
        'refresh-credit',
        'refresh-payment',
        'pay',
        'stop',
        'close-checkout',
        'exit',
        'exit-quote',
        'access',
      ]
        .includes(body.action)
    ) {
      const { data, error } = await admin.auth.getUser(
        clean(req.headers.get('Authorization')).replace(/^Bearer\s+/i, ''),
      );
      if (error || !data.user) return json({ error: 'Sign in to review your membership.' }, 401);
      if (body.action === 'access') return json({ enabled: releaseReady() });
      return json(await memberAction(admin, data.user, body));
    }
    const auth = await authenticateAal2AdminOrWorker({
      req,
      supabaseUrl: url,
      anonKey: Deno.env.get('SUPABASE_ANON_KEY')!,
      adminClient: admin,
      mfaPurpose: 'membership renewal administration',
    });
    if (!auth.ok || auth.actorType !== 'user') {
      return json({ error: 'Administrator verification required.' }, 403);
    }
    const settings = check(await admin.from('membership_settings').select('*').single());
    if (body.action === 'configure') {
      requireMember(typeof body.enabled === 'boolean' && body.confirm === true, 'Confirm this change.');
      if (body.enabled) {
        requireMember(
          releaseReady() && deliveryAllowed(),
          'Checkout and delivery are still locked for rollout.',
        );
        await assertBillingActionsEnabled(admin);
      }
      check(
        await admin.from('membership_settings').update({
          renewal_automation_enabled: body.enabled,
          updated_at: new Date().toISOString(),
          updated_by: auth.userId,
        }).eq('id', true),
      );
      return json({ updated: true });
    }
    if (body.action === 'test-letter') {
      requireMember(releaseReady() && deliveryAllowed() && body.confirm === true, 'Email delivery is locked.');
      const user = check(await admin.from('users').select('id,email').eq('id', auth.userId).single());
      const payload = sample('upcoming-30');
      await queueMessage(admin, { id: null, key: crypto.randomUUID() }, user, 'preview', 'email', {
        ...payload,
        subject: '[TEST] ' + payload.subject,
      });
      return json({ ok: true });
    }
    return json(await administration(admin, body, auth.userId, settings));
  } catch (error) {
    if (error instanceof MemberError) return json({ error: error.message }, 409);
    console.error('Renewal action requires review', error instanceof Error ? error.name : 'error');
    return json({
      error:
        'We could not confirm this step. Check your membership status before trying again or contact the club.',
    }, 500);
  } finally {
    if (leased) {
      await admin.from('membership_settings').update({ renewal_worker_lease_until: null }).eq('id', true);
    }
  }
});
