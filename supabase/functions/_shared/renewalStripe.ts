import { getActiveStripeMode } from './stripeMode.ts';
import { getConnectedStripeAccountId, stripeHeaders } from './stripeConnectAccount.ts';
import { check, renewalUrl, requireMember } from './renewalPolicy.ts';

export async function stripeAvailable(db: any) {
  try {
    if ((await getActiveStripeMode(db)).mode !== 'live') return null;
    return await getConnectedStripeAccountId(db);
  } catch {
    return null;
  }
}
export function checkoutFields(o: any) {
  const method = o.method === 'becs' ? 'au_becs_debit' : 'card';
  const fields = new URLSearchParams({
    mode: 'payment',
    'payment_method_types[0]': method,
    success_url: renewalUrl(o.period_id) + '&payment=return',
    cancel_url: renewalUrl(o.period_id) + '&payment=back',
    'line_items[0][price_data][currency]': 'aud',
    'line_items[0][quantity]': '1',
    'line_items[0][price_data][unit_amount]': String(o.fee + o.gift - o.credit),
    'line_items[0][price_data][product_data][name]': 'Bendigo Flying Club membership renewal',
    'metadata[renewal_order]': o.id,
    'payment_intent_data[metadata][renewal_order]': o.id,
    client_reference_id: o.id,
    expires_at: String(Math.floor(Date.parse(o.created_at) / 1000) + 3600),
  });
  if (o.recurring) {
    fields.set('customer_creation', 'always');
    fields.set('payment_intent_data[setup_future_usage]', 'off_session');
  }
  return fields;
}
export function paymentState(o: any, intent: any) {
  if (
    !intent?.id || intent.metadata?.renewal_order !== o.id || !intent.livemode || intent.currency !== 'aud' ||
    intent.amount !== o.fee + o.gift - o.credit ||
    (o.intent_id && o.intent_id !== intent.id)
  ) return 'review';
  if (intent.status === 'succeeded') return intent.amount_received === intent.amount ? 'received' : 'review';
  if (['requires_payment_method', 'canceled'].includes(intent.status)) return 'failed';
  return intent.status === 'processing' ? 'processing' : 'review';
}
async function call(db: any, o: any, endpoint: string, fields?: URLSearchParams) {
  // Pausing new charges must still allow pending BECS payments to settle and open links to expire.
  const creating = Boolean(fields) && !endpoint.endsWith('/expire');
  const { mode, secretKey } = await getActiveStripeMode(db, creating ? 'card' : 'reconcile');
  requireMember(
    mode === 'live' && o.stripe_account &&
      o.stripe_account === await getConnectedStripeAccountId(db, creating ? 'payment' : 'reconcile'),
    'Payment provider unavailable.',
  );
  const response = await fetch('https://api.stripe.com/v1/' + endpoint, {
    method: fields ? 'POST' : 'GET',
    body: fields,
    headers: stripeHeaders(
      secretKey,
      o.stripe_account,
      fields
        ? {
          'Content-Type': 'application/x-www-form-urlencoded',
          'Idempotency-Key': 'bfc-renewal-' + o.id + (endpoint.endsWith('/expire') ? '-expire' : ''),
        }
        : {},
    ),
  });
  const result = await response.json();
  if (response.ok) return result;
  if (response.status === 402 && result.error?.payment_intent) return result.error.payment_intent;
  throw new Error('Stripe confirmation required');
}
async function save(db: any, o: any, values: any) {
  return check<any>(
    await db.from('renewal_orders').update({ ...values, updated_at: new Date().toISOString() }).eq('id', o.id)
      .eq('state', o.state).select('*').single(),
  );
}
async function confirm(db: any, o: any, intent: any) {
  const state = paymentState(o, intent);
  if (state === 'received' && o.recurring) {
    const pm = await call(db, o, 'payment_methods/' + encodeURIComponent(intent.payment_method));
    const type = o.method === 'becs' ? 'au_becs_debit' : 'card';
    requireMember(
      pm.customer && intent.customer === pm.customer && pm.type === type,
      'Payment method needs review.',
    );
    // A stop request during Checkout wins over an earlier opt-in.
    const pref = check(
      await db.from('membership_payment_preferences').select('updated_at').eq('user_id', o.member_id)
        .maybeSingle(),
    );
    const exit = check(
      await db.from('renewal_exits').select('id').eq('member_id', o.member_id).gte('created_at', o.created_at)
        .limit(1),
    );
    const stopped = check(
      await db.from('renewal_activity').select('id').eq('period_id', o.period_id).eq('action', 'stop_auto').gte(
        'created_at',
        o.created_at,
      ).limit(1),
    );
    if (!exit.length && !stopped.length && (!pref || Date.parse(pref.updated_at) <= Date.parse(o.created_at))) {
      check(
        await db.from('membership_payment_preferences').upsert({
          user_id: o.member_id,
          payment_method: o.method,
          auto_renew: true,
          scholarship_contribution_enabled: o.recurring_gift,
          scholarship_recurring: o.recurring_gift,
          scholarship_contribution_amount: o.recurring_gift ? o.gift / 100 : 0,
          use_credit_first: o.credit_first,
          authority_status: 'ready',
          stripe_mode: 'live',
          is_test_mode: false,
          stripe_customer_id: pm.customer,
          stripe_payment_method_id: pm.id,
          stripe_payment_method_type: type,
          payment_method_display: (type === 'card' ? 'Card' : 'Bank account') + ' ending ' + pm[type].last4,
          consent_version: 'renewal-v2',
          consent_accepted_at: o.created_at,
          cancelled_at: null,
          updated_at: new Date().toISOString(),
          consent_text: 'Annual membership after advance notice until stopped. Prepaid first ' +
            o.credit_first + '. Annual scholarship gift in cents ' + (o.recurring_gift ? o.gift : 0),
        }, { onConflict: 'user_id' }),
      );
    }
  }
  return await save(db, o, {
    state,
    intent_id: intent.id,
    checkout_url: null,
    ...(state === 'received' ? { received_at: new Date().toISOString() } : {}),
    problem: state === 'review' ? 'Stripe payment needs review.' : null,
  });
}
export async function stripeStart(db: any, o: any, pref?: any) {
  if (o.automatic) {
    requireMember(
      pref?.auto_renew && pref.authority_status === 'ready' && pref.stripe_mode === 'live' &&
        pref.payment_method === o.method,
      'Automatic payment is not authorised.',
    );
    const current = check(
      await db.from('membership_payment_preferences').select('auto_renew,authority_status,updated_at').eq(
        'user_id',
        o.member_id,
      ).single(),
    );
    requireMember(
      current.auto_renew && current.authority_status === 'ready' && current.updated_at === pref.updated_at,
      'Authorisation changed. Please review your renewal.',
    );
    const form = new URLSearchParams({
      amount: String(o.fee + o.gift - o.credit),
      currency: 'aud',
      customer: pref.stripe_customer_id,
      payment_method: pref.stripe_payment_method_id,
      'payment_method_types[0]': o.method === 'becs' ? 'au_becs_debit' : 'card',
      'metadata[renewal_order]': o.id,
      confirm: 'true',
      off_session: 'true',
      description: 'BFC annual membership',
    });
    return await confirm(db, o, await call(db, o, 'payment_intents', form));
  }
  const session = await call(db, o, 'checkout/sessions', checkoutFields(o));
  if (!session?.url?.startsWith('https://checkout.stripe.com/') || session.client_reference_id !== o.id) {
    throw new Error('Unexpected payment session');
  }
  return await save(db, o, { state: 'checkout', session_id: session.id, checkout_url: session.url });
}
// Expire an unused checkout before offering a different method. An in-flight payment must be reconciled.
export async function closeCheckout(db: any, o: any) {
  requireMember(o?.state === 'checkout' && o.session_id, 'Refresh to check the payment status.');
  const session = await call(
    db,
    o,
    'checkout/sessions/' + encodeURIComponent(o.session_id) + '/expire',
    new URLSearchParams(),
  );
  requireMember(
    session.id === o.session_id && session.client_reference_id === o.id && session.status === 'expired',
    'Check your payment before trying again.',
  );
  return await save(db, o, { state: 'failed', checkout_url: null, problem: 'Checkout closed by member.' });
}
export async function stripeRefresh(db: any, o: any) {
  if (o.state === 'checkout') {
    const session = await call(
      db,
      o,
      'checkout/sessions/' + encodeURIComponent(o.session_id) + '?expand[]=payment_intent',
    );
    if (session.client_reference_id !== o.id || session.id !== o.session_id) {
      throw new Error('Payment reference changed');
    }
    if (session.status === 'expired') return await save(db, o, { state: 'failed', checkout_url: null });
    if (session.status !== 'complete') return o;
    return await confirm(db, o, session.payment_intent);
  }
  if (o.state === 'processing') {
    return await confirm(db, o, await call(db, o, 'payment_intents/' + encodeURIComponent(o.intent_id)));
  }
  return o;
}
// Called only from the account- and signature-verified webhook. Never trust event amounts.
export async function renewalWebhook(db: any, object: any, account: string) {
  if (!object.metadata?.renewal_order) return false;
  const o = check<any>(
    await db.from('renewal_orders').select('*').eq('id', object.metadata.renewal_order).eq(
      'stripe_account',
      account,
    ).maybeSingle(),
  );
  if (!o || !object.livemode) return true;
  if ([o.session_id, o.intent_id].includes(object.id) && ['checkout', 'processing'].includes(o.state)) {
    await stripeRefresh(db, o);
  }
  return true;
}
