import {
  audit,
  available,
  bankEnvelope,
  businessDays,
  cents,
  check,
  dueReference,
  exitAmounts,
  openStates,
  orderFor,
  releaseReady,
  requireMember,
} from '../_shared/renewalPolicy.ts';
import { closeCheckout, stripeAvailable, stripeRefresh, stripeStart } from '../_shared/renewalStripe.ts';
import { membershipLocalDate } from '../_shared/membershipRenewal.ts';
import { assertBillingActionsEnabled } from '../_shared/billingActions.ts';

export async function accounting(task: string, member: string, order?: string) {
  const key = Deno.env.get('INTEGRATION_WORKER_SECRET');
  if (!key) throw new Error('Accounting unavailable');
  const res = await fetch(Deno.env.get('SUPABASE_URL') + '/functions/v1/xero-sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Integration-Worker-Secret': key },
    body: JSON.stringify({ action: 'renewal-accounting', task, member, order }),
  });
  const result = await res.json();
  if (!res.ok || result.error) throw new Error('Accounting needs review');
  return result;
}
export async function liveBalance(user: string): Promise<number | null> {
  try {
    const result = await accounting('balance', user);
    return Number.isSafeInteger(result.available) ? result.available : null;
  } catch {
    return null;
  }
}
export async function clearToReturn(db: any, user: string, exclude?: string) {
  const exits = db.from('renewal_exits').select('id').eq('member_id', user).in('status', [
    'review',
    'requested',
    'approved',
  ]);
  const checks = await Promise.all([
    db.from('flight_logs').select('id').eq('student_id', user).is('xero_invoice_id', null).not(
      'is_test_mode',
      'is',
      true,
    ).not('financial_capture_suppressed', 'is', true)
      .or('payment_status.is.null,payment_status.not.in.(paid,free)').limit(1),
    db.from('ground_session_logs').select('id').eq('student_id', user).is('xero_invoice_id', null).not(
      'financial_capture_suppressed',
      'is',
      true,
    )
      .or('payment_status.is.null,payment_status.not.in.(paid,free)').limit(1),
    db.from('flight_charge_shares').select('id').eq('payer_id', user).is('xero_invoice_id', null).limit(1),
    db.from('membership_provider_payments').select('id').eq('user_id', user).in('status', [
      'pending',
      'processing',
    ]).limit(1),
    db.from('xero_invoice_portal_payments').select('id').eq('user_id', user).in('status', [
      'pending',
      'needs_review',
    ]).limit(1),
    db.from('renewal_orders').select('id').eq('member_id', user).in('state', openStates).limit(1),
    (exclude ? exits.neq('id', exclude) : exits).limit(1),
  ]);
  return checks.every((r) => !r.error && Array.isArray(r.data) && !r.data.length);
}
export async function eligibleReturn(db: any, user: string) {
  if (!await clearToReturn(db, user)) return null;
  return await liveBalance(user);
}
export async function guardianFor(db: any, membership: string) {
  const row = check<any>(
    await db.from('renewal_guardians').select('*').eq('membership_id', membership).maybeSingle(),
  );
  if (!row) return null;
  const result = await db.auth.admin.getUserById(row.guardian_id);
  const user = result.data?.user;
  return user?.email_confirmed_at && user.email?.trim().toLowerCase() === row.verified_email ? row : null;
}
export async function resolveMember(db: any, actor: any, target: string, assisted = false) {
  const found = target && target !== 'mine'
    ? check<any>(
      await db.from('membership_financial_periods').select('id,membership_id').eq('id', target).maybeSingle(),
    )
    : null;
  const query = db.from('club_memberships').select('*,product:membership_classes(*)');
  const m = check<any>(
    await (found
      ? query.eq('id', found.membership_id)
      : query.eq('user_id', actor.id).order('commenced_at', { ascending: false }).limit(1)).maybeSingle(),
  );
  const unavailable =
    'This link is unavailable. Sign in with the account that received it or open My membership.';
  requireMember(m && (!target || target === 'mine' || found), unavailable);
  const junior = m.product.name.toLowerCase() === 'junior';
  const guardian = junior ? await guardianFor(db, m.id) : null;
  const self = m.user_id === actor.id;
  requireMember(self || guardian?.guardian_id === actor.id || assisted, unavailable);
  const today = membershipLocalDate();
  const periods = check<any[]>(
    await db.from('membership_financial_periods').select('*').eq('membership_id', m.id).order(
      'financial_year_start',
      { ascending: false },
    ),
  );
  const current = periods.find((p) => p.financial_year_start <= today && p.financial_year_end >= today);
  const p = found
    ? periods.find((p) => p.id === found.id)
    : periods.find((p) => p.payment_first && p.financial_year_end >= today);
  if (assisted) {
    requireMember(found && (!junior || guardian), 'Verify the guardian or member before assisting.');
  }
  const canAct = assisted || (!junior && self) || (junior && actor.id === guardian?.guardian_id);
  const covered = periods.find((p) =>
    p.financial_year_end >= today && ['paid', 'waived', 'fee_exempt'].includes(p.fee_disposition)
  );
  return { m, p, current, covered, today, junior, canAct, self, assisted, actor };
}
export const exitColumns = 'id,effective,status,available,donation,refund,created_at';
export function publicExit(e: any) {
  return e
    ? { ...e, refundDue: e.refund ? businessDays(membershipLocalDate(new Date(e.created_at))) : null }
    : null;
}
export async function getOrder(db: any, p: string) {
  return check<any>(
    await db.from('renewal_orders').select('*').eq('period_id', p).order('created_at', { ascending: false })
      .limit(1).maybeSingle(),
  );
}
export async function advance(db: any, o: any) {
  if (!o) return;
  if (['checkout', 'processing'].includes(o.state)) o = await stripeRefresh(db, o);
  if (o.state === 'received') await accounting('post', o.member_id, o.id);
  if (o.state === 'transfer') {
    const { paid } = await accounting('refresh', o.member_id, o.id);
    if (paid) {
      check(
        await db.from('renewal_orders').update({ state: 'paid', updated_at: new Date().toISOString() }).eq(
          'id',
          o.id,
        ).eq('state', 'transfer'),
      );
    }
  }
  if (['starting', 'posting'].includes(o.state) && Date.now() - Date.parse(o.updated_at) > 15 * 60000) {
    check(
      await db.from('renewal_orders').update({
        state: 'review',
        problem: 'Interrupted payment. Check Stripe and Xero before retrying.',
      }).eq('id', o.id).eq('state', o.state),
    );
  }
}
export async function begin(db: any, context: any, input: any, offer: any, pref?: any) {
  await assertBillingActionsEnabled(db);
  const { m, p, actor } = context;
  requireMember(releaseReady() && offer.open && context.canAct, 'Renewals are not open for this membership.');
  const order = orderFor(input, offer);
  if (['card', 'becs'].includes(order.method)) {
    requireMember(
      order.fee + order.gift - order.credit >= 50,
      'Use bank transfer or switch off prepaid credit for card or debit payments below $0.50.',
    );
    const xero = check(
      await db.from('xero_sync_settings').select('stripe_payment_account_code').eq('id', true).single(),
    );
    requireMember(
      xero?.stripe_payment_account_code,
      'Online payments are unavailable. Choose bank transfer or contact the club.',
    );
  }
  const link = check(
    await db.from('users').select('xero_tenant_id,xero_contact_id').eq('id', m.user_id).single(),
  );
  const connection = check(
    await db.from('xero_connection_settings').select(
      'tenant_id,expected_tenant_id,disconnected_at,posting_enabled,connection_mode',
    ).eq('id', true).single(),
  );
  requireMember(
    connection?.posting_enabled && connection.connection_mode === 'posting' && !connection.disconnected_at &&
      connection.tenant_id === connection.expected_tenant_id && link.xero_tenant_id === connection.tenant_id &&
      link.xero_contact_id,
    'Billing is unavailable. Please contact the club before paying.',
  );
  if (order.credit) {
    const credit = await liveBalance(m.user_id);
    requireMember(
      credit !== null && credit >= order.credit,
      'We could not confirm enough prepaid credit. Refresh or choose another payment method.',
    );
  }
  const id = check<any>(
    await db.rpc('begin_renewal_order', {
      p_order: {
        ...order,
        member_id: m.user_id,
        actor_id: actor.id,
        class_id: m.membership_class_id,
        period_id: p.id,
        automatic: !!pref,
        authority: pref?.updated_at,
        stripe_account: offer.stripeAccount,
      },
    }),
  );
  let o = await getOrder(db, p.id);
  if (o?.id !== id) throw new Error('Order changed');
  if (['card', 'becs'].includes(order.method)) {
    o = await stripeStart(db, o, pref);
    if (o.state === 'checkout') return { redirect: o.checkout_url };
  } else {
    o = check(
      await db.from('renewal_orders').update({ state: 'received' }).eq('id', id).eq('state', 'starting').select(
        '*',
      ).single(),
    );
  }
  await advance(db, o);
  return { ok: true };
}
export async function memberAction(db: any, actor: any, body: any, assisted = false) {
  const context = await resolveMember(db, actor, body.periodId, assisted);
  const { m, p, current, covered, today, junior, canAct } = context;
  const uid = m.user_id;
  const existing = check<any>(
    await db.from('renewal_exits').select(exitColumns).eq('membership_id', m.id).maybeSingle(),
  );
  if (existing) {
    return {
      former: m.legal_status !== 'current',
      exit: canAct ? publicExit(existing) : { effective: existing.effective, status: 'recorded' },
    };
  }
  if (m.legal_status !== 'current') return { former: true };
  if (!canAct) return { guardianRequired: true };
  const action = body.action;
  if (assisted) requireMember(['offer', 'pay'].includes(action), 'Member authorisation required.');
  if (action === 'stop') {
    check(
      await db.from('membership_payment_preferences').update({
        auto_renew: false,
        use_credit_first: false,
        scholarship_recurring: false,
        updated_at: new Date().toISOString(),
      }).eq('user_id', uid),
    );
    await audit(db, m.id, actor.id, 'stop_auto', p?.id);
    return { ok: true };
  }
  requireMember(releaseReady(), 'Renewal checkout is not open yet.');
  if (action === 'close-checkout') {
    const currentOrder = p && await getOrder(db, p.id);
    requireMember(
      body.confirm === true && currentOrder?.actor_id === actor.id,
      'Check the payment status first.',
    );
    await closeCheckout(db, currentOrder);
    await audit(db, m.id, actor.id, 'checkout_closed', p.id);
    return { ok: true };
  }
  if (action === 'exit-quote') {
    return {
      available: await eligibleReturn(db, uid),
      refundReady: !!Deno.env.get('RENEWAL_REFUND_KEY'),
      verified: Date.now() - Date.parse(actor.last_sign_in_at || '') < 15 * 60000,
    };
  }
  if (action === 'exit') {
    requireMember(
      body.confirm === true && ['now', 'end'].includes(body.when),
      'Confirm when your membership should end.',
    );
    const effective = body.when === 'now'
      ? today
      : covered && new Date(Date.parse(covered.financial_year_end) + 86400000).toISOString().slice(0, 10);
    requireMember(effective && effective === body.effective, 'Check the membership end date.');
    if (p) {
      const order = await getOrder(db, p.id);
      if (order?.state === 'checkout') {
        try {
          await closeCheckout(db, order);
        } catch {
          await audit(db, m.id, actor.id, 'checkout_expiry_needs_review', p.id);
        }
      }
    }
    const funds = exitAmounts(body, body.review === true ? null : await eligibleReturn(db, uid));
    if (funds.refund || funds.donation) {
      requireMember(
        Date.now() - Date.parse(actor.last_sign_in_at || '') < 15 * 60000,
        'Please sign in again before giving payment instructions.',
      );
    }
    const sealed_bank = funds.refund ? await bankEnvelope(m.id, body.bank) : null;
    const id = check(
      await db.rpc('record_renewal_exit', {
        p_exit: {
          ...funds,
          member_id: uid,
          membership_id: m.id,
          actor_id: actor.id,
          effective,
          sealed_bank,
          feedback: String(body.feedback || ''),
        },
      }),
    );
    check(await db.rpc('finish_renewal_exits'));
    return {
      exit: publicExit(check(await db.from('renewal_exits').select(exitColumns).eq('id', id).single())),
    };
  }
  const settings = check<any>(await db.from('membership_settings').select('*').eq('id', true).single());
  const config = check<any>(await db.from('renewal_config').select('*').eq('id', true).single());
  const pref = check<any>(
    await db.from('membership_payment_preferences').select(
      'auto_renew,scholarship_recurring,use_credit_first,authority_status',
    ).eq('user_id', uid).maybeSingle(),
  );
  const profile = check<any>(
    await db.from('users').select('name,xero_contact_id,xero_tenant_id').eq('id', uid).single(),
  );
  const o = p && await getOrder(db, p.id);
  const active = o && o.state !== 'failed';
  const stripeAccount = assisted ? null : await stripeAvailable(db);
  const bank = config.account_name && config.bsb && config.account_number
    ? { name: config.account_name, bsb: config.bsb, account: config.account_number }
    : null;
  const open = Boolean(
    profile.xero_contact_id && profile.xero_tenant_id && p?.payment_first && !active &&
      settings.renewal_automation_enabled && p.financial_year_start >= settings.renewal_automation_start_date &&
      today >= settings.renewal_automation_start_date && p.financial_year_end >= today &&
      ['invoice_required', 'overdue'].includes(p.fee_disposition) && !p.xero_invoice_id,
  );
  let row = null;
  if (open && !assisted && profile.xero_contact_id) {
    row = check(
      await db.from('xero_balance_snapshots').select('*').eq('contact_id', profile.xero_contact_id).eq(
        'tenant_id',
        profile.xero_tenant_id,
      ).maybeSingle(),
    );
  }
  const refreshed = body.action === 'refresh-credit' && open && !assisted;
  const prepaid = refreshed ? await liveBalance(uid) : available(row);
  // A refresh may be the first successful balance lookup. The next submit rechecks live funds.
  if (action === 'pay' && !assisted && open && body.credit && (!row || body.credit > (prepaid ?? 0))) {
    requireMember(false, 'Your credit changed. Refresh or choose another payment method.');
  }
  const methods = [
    ...(prepaid ? ['credit'] : []),
    ...(bank ? ['bank'] : []),
    ...(stripeAccount ? ['card', 'becs'] : []),
  ];
  const offer = {
    open,
    methods,
    canSave: !junior && !assisted,
    prepaid,
    minimum: settings.scholarship_contribution_available ? cents(settings.scholarship_minimum_amount) : null,
    fee: p ? cents(p.membership_fee_amount) : 0,
  };
  if (action === 'pay') {
    requireMember(
      body.confirm === true &&
        (!assisted || (!body.gift && !body.credit && body.method === 'bank' && body.assistedConsent === true)),
      'Confirm the payment details.',
    );
    if (assisted && p) await audit(db, m.id, actor.id, 'staff_confirmed_bank_request', p.id);
    return await begin(db, context, body, { ...offer, stripeAccount });
  }
  if (action === 'refresh-payment' && active) {
    await advance(db, o);
    return { ok: true };
  }
  if (action === 'visit' && open) {
    await audit(db, m.id, actor.id, 'opened', p.id);
    return { ok: true };
  }
  const end = current?.financial_year_end;
  const paid = p && ['paid', 'waived', 'fee_exempt'].includes(p.fee_disposition);
  return {
    ...offer,
    checkedAt: refreshed ? new Date().toISOString() : row?.checked_at,
    needsLink: !profile.xero_contact_id || !profile.xero_tenant_id,
    periodId: p?.id,
    name: profile.name,
    membership: m.product.name,
    auto: !!pref?.auto_renew,
    today,
    start: p?.financial_year_start,
    end: p?.financial_year_end,
    due: p?.due_date,
    paid,
    failed: o?.state === 'failed' && !o?.problem?.startsWith('Checkout closed'),
    state: active ? o.state : null,
    link: o?.state === 'checkout' && o.actor_id === actor.id ? o.checkout_url : null,
    paidThrough: covered
      ? new Date(Date.parse(covered.financial_year_end) + 86400000).toISOString().slice(0, 10)
      : null,
    gift: active ? o.gift : 0,
    credit: active ? o.credit : 0,
    invoice: p?.xero_invoice_number,
    reference: p ? dueReference(p.id) : null,
    bank: o?.state === 'transfer' ? bank : null,
    remaining: p?.xero_amount_due != null ? cents(p.xero_amount_due) : null,
    card: paid || current && ['paid', 'waived', 'fee_exempt'].includes(current.fee_disposition)
      ? {
        start: paid ? p.financial_year_start : current.financial_year_start,
        end: paid ? p.financial_year_end : end,
      }
      : null,
  };
}
