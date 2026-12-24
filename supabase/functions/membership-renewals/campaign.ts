import { dayDifference, membershipLocalDate } from '../_shared/membershipRenewal.ts';
import {
  autoNoticeKey,
  available,
  cents,
  check,
  deliveryAllowed,
  dueReference,
  highlights,
  noticeAllowsCharge,
  releaseReady,
  reminder,
} from '../_shared/renewalPolicy.ts';
import { letter } from '../_shared/renewalMail.ts';
import { advance, begin, exitColumns, getOrder, guardianFor, liveBalance } from './checkout.ts';
import { stripeAvailable } from '../_shared/renewalStripe.ts';

async function recipient(db: any, m: any) {
  const user = check<any>(
    await db.from('users').select('id,name,email,mobile_phone,phone,xero_contact_id,xero_tenant_id').eq(
      'id',
      m.user_id,
    ).single(),
  );
  if (m.product.name.toLowerCase() !== 'junior') return { ...user, guardian: false };
  const guardian = await guardianFor(db, m.id);
  if (!guardian) throw new Error('Guardian needed');
  const contact = check<any>(
    await db.from('users').select('email,mobile_phone,phone').eq('id', guardian.guardian_id).single(),
  );
  return { ...user, ...contact, email: guardian.verified_email, guardian: true };
}

export async function messageFor(db: any, p: any, settings: any, config: any, today: string, send: any) {
  const m = p.member;
  const user = await recipient(db, m);
  const message = (stage: string, options: any = {}) =>
    letter({
      stage,
      name: user.name || 'member',
      guardian: user.guardian,
      period: p.id,
      product: m.product.name,
      fee: cents(p.membership_fee_amount),
      gift: cents(p.scholarship_contribution_amount),
      due: p.due_date,
      end: p.financial_year_end,
      ...options,
    });
  const exits = check(await db.from('renewal_exits').select('id').eq('membership_id', m.id).limit(1));
  if (exits.length) return;
  if (m.legal_status !== 'current') {
    if (m.legal_status === 'ceased_non_payment' && p.fee_disposition === 'ceased') {
      await send(
        db,
        p,
        user,
        'cancelled',
        'email',
        message('cancelled', { exit: { effective: membershipLocalDate(new Date(m.ended_at)) } }),
      );
    }
    return;
  }
  let o = await getOrder(db, p.id);
  if (o?.state === 'transfer') {
    if (
      p.fee_disposition === 'paid' || !p.xero_last_synced_at ||
      Date.now() - Date.parse(p.xero_last_synced_at) > 6 * 3600000
    ) await advance(db, o);
    o = await getOrder(db, p.id);
  }
  if (o?.state === 'review') throw new Error('Payment review');
  if (o?.state === 'paid' || (!o && p.fee_disposition === 'paid')) {
    await send(db, p, user, 'paid', 'email', message('paid', { gift: o?.gift, credit: o?.credit }));
    return;
  }
  if (o?.state === 'transfer') {
    if (!config.account_name || !config.bsb || !config.account_number) {
      throw new Error('Confirm transfer instructions');
    }
    await send(
      db,
      p,
      user,
      'transfer',
      'email',
      message('transfer', {
        ref: dueReference(p.id),
        credit: o.credit,
        gift: o.gift,
        bank: { name: config.account_name, bsb: config.bsb, account: config.account_number },
      }),
    );
    return;
  }
  if (o?.state === 'received' && Date.now() - Date.parse(o.updated_at) > 15 * 60000) {
    throw new Error('Payment review');
  }
  if (o?.state === 'processing') await send(db, p, user, 'processing', 'email', message('processing'));
  if (o && o.state !== 'failed') return;
  if (!['invoice_required', 'overdue'].includes(p.fee_disposition) || p.xero_invoice_id) return;
  const pref = check<any>(
    await db.from('membership_payment_preferences').select('*').eq('user_id', user.id).maybeSingle(),
  );
  const auto = !o && !user.guardian && pref?.auto_renew && pref.authority_status === 'ready';
  const before = dayDifference(p.due_date, today);
  const noticeKey = auto ? autoNoticeKey(p, pref) : 'notice';
  if (auto && before === 0) {
    const notice = check(
      await db.from('membership_renewal_deliveries').select('stage,status,sent_at,delivered_at,payload').eq(
        'period_id',
        p.id,
      ).eq('stage', noticeKey).eq('channel', 'email').maybeSingle(),
    );
    if (noticeAllowsCharge(notice, p, pref, today) && deliveryAllowed()) {
      const fee = cents(p.membership_fee_amount), gift = cents(p.scholarship_contribution_amount);
      const confirmed = pref.use_credit_first ? await liveBalance(user.id) : 0;
      const credit = Math.min(fee + gift, confirmed ?? 0);
      const account = await stripeAvailable(db);
      if (
        confirmed !== null && notice.payload.credit === credit && account && notice.payload.to === user.email &&
        notice.payload.authority === pref.updated_at
      ) {
        const method = credit === fee + gift ? 'credit' : pref.payment_method;
        await begin(db, { p, m, actor: { id: user.id }, canAct: true }, { method, credit, gift, fee }, {
          fee,
          methods: ['credit', 'card', 'becs'],
          prepaid: confirmed,
          minimum: settings.scholarship_contribution_available
            ? cents(settings.scholarship_minimum_amount)
            : null,
          open: true,
          stripeAccount: account,
        }, pref);
        return;
      }
    }
  }
  const opened = check(
    await db.from('renewal_activity').select('id').eq('period_id', p.id).eq('action', 'opened').lt(
      'created_at',
      new Date(Date.now() - 86400000).toISOString(),
    ).limit(1),
  );
  const stage = reminder(today, p, settings, auto, opened.length > 0 && !auto);
  let key = stage.key;
  if (o?.state === 'failed' && Date.now() - Date.parse(o.updated_at) < 86400000 && key !== 'final') {
    key = 'failed';
  }
  const unique = key === 'notice' ? noticeKey : key === 'failed' ? 'failed-' + o.id : key;
  const old = check(
    await db.from('membership_renewal_deliveries').select('id,status,delivered_at').eq('period_id', p.id).eq(
      'stage',
      unique,
    ).eq('channel', 'email').maybeSingle(),
  );
  if (key === 'final' && old?.status === 'sent' && old.delivered_at) {
    await send(
      db,
      p,
      user,
      'final',
      'sms',
      message('final', { end: membershipLocalDate(new Date(p.grace_expires_at)) }),
    );
    if (await db.rpc('expire_renewal_offer', { p_id: p.id }).then(check)) {
      await send(db, p, user, 'cancelled', 'email', message('cancelled', { exit: { effective: today } }));
    }
    return;
  }
  if (old?.status === 'unknown' || old?.status === 'sent' && !stage.sms) return;
  let stats;
  if (
    (key === 'upcoming-30' || key === 'issued') && config.highlights_from_year &&
    +p.financial_year_start.slice(0, 4) >= config.highlights_from_year
  ) {
    const lastYear = (+p.financial_year_start.slice(0, 4) - 1) + p.financial_year_start.slice(4);
    const rows = check(
      await db.from('flight_logs').select(
        'flight_duration,landings,aircraft_id,private_aircraft_registration,is_test_mode',
      ).eq('student_id', user.id).gte('start_time', lastYear + 'T00:00:00+10:00').lt(
        'start_time',
        p.financial_year_start + 'T00:00:00+10:00',
      ),
    );
    stats = highlights(config.highlights_from_year, p.financial_year_start, rows);
  }
  let credit = 0;
  if (key === 'notice' && pref.use_credit_first) {
    const snapshot = check(
      await db.from('xero_balance_snapshots').select('*').eq('contact_id', user.xero_contact_id).eq(
        'tenant_id',
        user.xero_tenant_id,
      ).maybeSingle(),
    );
    const amount = available(snapshot);
    if (amount === null) throw new Error('Credit unavailable');
    credit = Math.min(amount, cents(p.amount_due));
  }
  let deadline = membershipLocalDate(new Date(p.grace_expires_at));
  if (key === 'final' && !old && dayDifference(deadline, today) < 5) {
    const date = new Date(Date.parse(today) + 6 * 86400000);
    deadline = date.toISOString().slice(0, 10);
    check(
      await db.from('membership_financial_periods').update({ grace_expires_at: date.toISOString() }).eq(
        'id',
        p.id,
      ),
    );
  }
  const payload = message(key, {
    stats,
    auto: !!auto && before > 0,
    creditFirst: pref?.use_credit_first,
    credit,
    end: deadline,
  });
  await send(
    db,
    p,
    user,
    unique,
    'email',
    key === 'notice' ? { ...payload, credit, to: user.email, authority: pref.updated_at } : payload,
  );
  if (stage.sms && key !== 'failed') await send(db, p, user, key, 'sms', payload);
}
export async function campaign(db: any, settings: any, send: any) {
  const today = membershipLocalDate();
  if (!releaseReady()) return { skipped: true };
  check(await db.rpc('finish_renewal_exits'));
  // Finish already-authorised payments even when new invitations are paused.
  const pending = check<any[]>(
    await db.from('renewal_orders').select('*').in('state', [
      'starting',
      'checkout',
      'processing',
      'received',
      'posting',
    ])
      .order('checked_at', { nullsFirst: true }).limit(8),
  );
  for (const o of pending) {
    try {
      await advance(db, o);
    } catch { /* Do not submit another payment. See the order on the admin report. */ }
    check(await db.from('renewal_orders').update({ checked_at: new Date().toISOString() }).eq('id', o.id));
  }
  if (!deliveryAllowed()) return { skipped: true };
  const exits = check<any[]>(
    await db.from('renewal_exits').select(
      exitColumns + ',membership_id,member:club_memberships(*,product:membership_classes(name))',
    ).is('notified_at', null).limit(15),
  );
  for (const row of exits) {
    try {
      const user = await recipient(db, row.member);
      const owner = check(
        await db.from('membership_financial_periods').select('id').eq('membership_id', row.membership_id).order(
          'financial_year_start',
          { ascending: false },
        ).limit(1).maybeSingle(),
      );
      const payload = letter({
        name: user.name,
        guardian: user.guardian,
        stage: 'cancelled',
        exit: row,
        product: row.member.product.name,
        period: owner?.id || 'mine',
        fee: 0,
        due: today,
        end: today,
      });
      await send(db, { id: null, key: row.id }, user, 'cancelled', 'email', payload);
      const delivery = check(
        await db.from('membership_renewal_deliveries').select('status').eq(
          'dedup_key',
          row.id + ':cancelled:email',
        ).single(),
      );
      if (delivery.status === 'failed' || delivery.status === 'unknown') {
        throw new Error('Delivery requires review');
      }
      if (delivery.status === 'sent') {
        check(
          await db.from('renewal_exits').update({
            notified_at: new Date().toISOString(),
            notification_failed: false,
          }).eq('id', row.id),
        );
      }
    } catch {
      await db.from('renewal_exits').update({ notification_failed: true }).eq('id', row.id);
    }
  }
  if (!settings.renewal_automation_enabled || today < settings.renewal_automation_start_date) {
    return { skipped: true };
  }
  check(await db.rpc('prepare_membership_renewals', { p_as_of: today }));
  const config = check(await db.from('renewal_config').select('*').single());
  const periods = check<any[]>(
    await db.from('membership_financial_periods').select(
      '*,member:club_memberships(*,product:membership_classes(name))',
    )
      .eq('payment_first', true).gte('financial_year_end', today).lte(
        'due_date',
        new Date(Date.parse(today) + settings.renewal_invoice_lead_days * 86400000).toISOString().slice(0, 10),
      )
      .not('fee_disposition', 'in', '(waived,fee_exempt)')
      .or(
        'renewal_checked_at.is.null,renewal_checked_at.lt.' + new Date(Date.now() - 4 * 3600000).toISOString(),
      ).order('renewal_checked_at', { nullsFirst: true }).limit(35),
  );
  const results = [];
  for (const p of periods) {
    let error = null;
    try {
      await messageFor(db, p, settings, config, today, send);
    } catch (e) {
      error = e instanceof Error && e.message === 'Guardian needed'
        ? 'Verify a guardian before renewal.'
        : 'Review contact, payment or delivery status before continuing.';
    }
    check(
      await db.from('membership_financial_periods').update({
        renewal_error: error,
        renewal_checked_at: new Date().toISOString(),
      }).eq('id', p.id),
    );
    results.push({ id: p.id, error });
  }
  return { results };
}
