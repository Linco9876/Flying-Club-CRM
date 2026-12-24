import {
  audit,
  bankEnvelope,
  cents,
  check,
  deliveryAllowed,
  releaseReady,
  requireMember,
} from '../_shared/renewalPolicy.ts';
import { brandPortalEmailHtml } from '../_shared/emailBranding.ts';
import { letter } from '../_shared/renewalMail.ts';
import { membershipLocalDate } from '../_shared/membershipRenewal.ts';
import { clearToReturn, exitColumns, liveBalance, memberAction, publicExit } from './checkout.ts';
import { stripeAvailable } from '../_shared/renewalStripe.ts';

export const sample = (stage: string) =>
  letter({
    name: 'Alex',
    product: 'Full',
    stage,
    period: 'mine',
    fee: 15000,
    due: '2027-07-01',
    end: stage === 'final' ? '2027-08-30' : '2028-06-30',
    exit: { effective: '2027-07-01', donation: 2000, refund: 5000 },
    ref: 'BFC-EXAMPLE',
    bank: { name: 'Example only', bsb: '------', account: '--------' },
  });
export async function administration(db: any, body: any, actor: string, settings: any) {
  const { action } = body;
  const config = check<any>(await db.from('renewal_config').select('*').single());
  if (action === 'settings') {
    const { from, bsb, account, name } = body;
    requireMember(
      from === null || Number.isInteger(from) && from >= 2028 && from < 2100,
      'Choose a year from 2028 onwards.',
    );
    requireMember(
      (!name && !bsb && !account) ||
        name?.trim().length > 1 && name.length <= 100 && /^\d{6}$/.test(bsb) && /^\d{5,10}$/.test(account),
      'Enter all club bank details or leave all fields blank.',
    );
    check(
      await db.from('renewal_config').update({
        highlights_from_year: from,
        bsb,
        account_number: account,
        account_name: name.trim(),
        updated_by: actor,
        updated_at: new Date().toISOString(),
      }).eq('id', true),
    );
    return { ok: true };
  }
  if (action === 'guardian') {
    const m = check<any>(
      await db.from('club_memberships').select('*,product:membership_classes(name)').eq('id', body.membershipId)
        .single(),
    );
    requireMember(
      m.product.name.toLowerCase() === 'junior' && m.legal_status === 'current',
      'Current junior membership required.',
    );
    if (body.remove === true) {
      check(await db.from('renewal_guardians').delete().eq('membership_id', m.id));
    } else {
      const email = String(body.email || '').trim().toLowerCase();
      requireMember(
        body.verified === true && /^[^\s@%]+@[^\s@%]+\.[^\s@%]+$/.test(email),
        'Check the guardian identity and permission.',
      );
      const guardian = check<any>(await db.from('users').select('id').eq('email', email).maybeSingle());
      requireMember(
        guardian && guardian.id !== m.user_id,
        'Use a separate verified portal account for the guardian.',
      );
      const { data } = await db.auth.admin.getUserById(guardian.id);
      requireMember(
        data.user?.email_confirmed_at && data.user.email?.toLowerCase() === email,
        'The guardian must first verify their portal email.',
      );
      check(
        await db.from('renewal_guardians').upsert({
          membership_id: m.id,
          guardian_id: guardian.id,
          verified_email: email,
          verified_by: actor,
          verified_at: new Date().toISOString(),
        }),
      );
    }
    await audit(db, m.id, actor, body.remove ? 'guardian_removed' : 'guardian_verified');
    return { ok: true };
  }
  if (action === 'assist') {
    return await memberAction(db, { id: actor }, {
      ...body,
      action: body.confirm ? 'pay' : 'offer',
      method: 'bank',
      credit: 0,
      gift: 0,
    }, true);
  }
  if (['approve-return', 'reveal-bank', 'processed'].includes(action)) {
    const row = check<any>(await db.from('renewal_exits').select('*').eq('id', body.id).single());
    const event = () => audit(db, row.membership_id, actor, action);
    requireMember(
      row.actor_id !== actor && row.member_id !== actor,
      'Another administrator must handle this request.',
    );
    const verify = async () => {
      requireMember(
        await clearToReturn(db, row.member_id, row.id),
        'Review unresolved charges before proceeding.',
      );
      const live = await liveBalance(row.member_id);
      requireMember(
        live !== null && live === row.refund + row.donation,
        'Credit changed. Review outstanding charges before proceeding.',
      );
    };
    if (action === 'reveal-bank') {
      requireMember(
        row.status === 'approved' && row.sealed_bank,
        'Approve the refund before viewing bank details.',
      );
      await verify();
      await event();
      return { bank: await bankEnvelope(row.membership_id, row.sealed_bank, true) };
    }
    requireMember(body.confirm === true, 'Check the payment and credit history first.');
    if (action === 'approve-return') {
      requireMember(
        row.status === 'requested' && row.actor_id !== actor && row.member_id !== actor,
        'Another administrator must check this request.',
      );
      await verify();
      check(
        await db.from('renewal_exits').update({
          status: 'approved',
          approved_by: actor,
          updated_at: new Date().toISOString(),
        }).eq('id', row.id).eq('status', 'requested').select('id').single(),
      );
    } else {
      requireMember(row.status === 'approved' || row.status === 'review', 'Check the status first.');
      const reference = String(body.reference || '').trim();
      requireMember(
        reference.length >= 3 && reference.length <= 80,
        'Enter a transaction or review reference.',
      );
      check(
        await db.from('renewal_exits').update({
          status: 'processed',
          sealed_bank: null,
          reference,
          processed_by: actor,
          updated_at: new Date().toISOString(),
        }).eq('id', row.id).eq('status', row.status).select('id').single(),
      );
    }
    await event();
    return { ok: true };
  }
  requireMember(action === 'preview', 'Unknown action.');
  const today = membershipLocalDate();
  const monthDay = String(settings.financial_year_start_month).padStart(2, '0') + '-' +
    String(settings.financial_year_start_day).padStart(2, '0');
  const thisCycle = Date.parse(today.slice(0, 4) + '-' + monthDay);
  const targetYear = Math.max(
    2027,
    +settings.renewal_automation_start_date.slice(0, 4),
    +today.slice(0, 4) +
      (Date.parse(today) > thisCycle + (settings.non_payment_grace_days + 30) * 86400000 ? 1 : 0),
  );
  const year = body.year || targetYear;
  requireMember(Number.isInteger(year) && year >= 2027 && year < 2100, 'Check the renewal year.');
  const start = year + '-' + monthDay;
  const [members, periods, guardians, exits] = await Promise.all([
    db.from('club_memberships').select(
      'id,user_id,legal_status,commenced_at,product:membership_classes(name,annual_fee,is_fee_exempt),member:users!user_id(name,email,xero_contact_id)',
    ),
    db.from('membership_financial_periods').select(
      'id,membership_id,fee_disposition,membership_fee_amount,scholarship_contribution_amount,renewal_error,xero_invoice_number',
    ).eq('financial_year_start', start).eq('payment_first', true),
    db.from('renewal_guardians').select('membership_id,verified_email'),
    db.from('renewal_exits').select(exitColumns + ',membership_id,notification_failed')
      .or(
        'and(effective.gt.' + (year - 1) + '-' + monthDay + ',effective.lte.' + start +
          '),status.in.(requested,review,approved),notification_failed.eq.true',
      ),
  ]);
  const ps = check<any[]>(periods), gs = check<any[]>(guardians), xs = check<any[]>(exits);
  const ids = ps.map((p) => p.id);
  const orders: any[] = [], failures: any[] = [];
  for (let index = 0; index < ids.length; index += 65) {
    const batch = ids.slice(index, index + 65);
    orders.push(
      ...check<any[]>(
        await db.from('renewal_orders').select('period_id,state,problem,updated_at').in('period_id', batch)
          .order('created_at', { ascending: false }),
      ),
    );
    failures.push(
      ...check<any[]>(
        await db.from('membership_renewal_deliveries').select('period_id,status').in('period_id', batch).in(
          'status',
          ['failed', 'unknown'],
        ),
      ),
    );
  }
  const list = check<any[]>(members).flatMap((m) => {
    const p = ps.find((p) => p.membership_id === m.id), exit = xs.find((x) => x.membership_id === m.id);
    if (!p && !exit && (m.legal_status !== 'current' || m.commenced_at?.slice(0, 10) >= start)) return [];
    const order = orders.find((o) => o.period_id === p?.id),
      guardian = gs.find((g) => g.membership_id === m.id)?.verified_email;
    const junior = m.product.name.toLowerCase() === 'junior';
    const issues = [
      order?.state === 'review' && 'Review payment history',
      exit?.notification_failed && 'Cancellation notice failed',
      !m.member?.email && 'Email missing',
      junior && !guardian && 'Guardian needed',
      !m.member?.xero_contact_id && !m.product.is_fee_exempt && 'Xero link missing',
      failures.some((d) => d.period_id === p?.id) && 'Delivery failed',
      p?.renewal_error,
      order?.problem,
      order?.state === 'failed' && 'Payment failed',
    ].filter(Boolean);
    const state = exit
      ? 'cancelled'
      : m.product.is_fee_exempt || ['waived', 'fee_exempt'].includes(p?.fee_disposition)
      ? 'exempt'
      : p?.fee_disposition === 'paid'
      ? 'paid'
      : p?.fee_disposition === 'ceased'
      ? 'cancelled'
      : order?.state || 'due';
    return [{
      id: m.id,
      name: m.member?.name,
      product: m.product.name,
      period: p?.id,
      invoice: p?.xero_invoice_number,
      guardian,
      junior,
      issues,
      state,
      exit: publicExit(exit),
      fee: cents(p?.membership_fee_amount ?? m.product.annual_fee),
      gift: cents(p?.scholarship_contribution_amount || 0),
    }];
  });
  return {
    list,
    year,
    config: {
      from: config.highlights_from_year,
      name: config.account_name || '',
      bsb: config.bsb || '',
      account: config.account_number || '',
    },
    enabled: settings.renewal_automation_enabled && releaseReady(),
    delivery: releaseReady() && deliveryAllowed(),
    checkout: releaseReady(),
    stripe: !!await stripeAvailable(db),
    today,
    samples: Object.fromEntries(
      await Promise.all(
        [
          'upcoming-30',
          'notice',
          'abandoned',
          'failed',
          'transfer',
          'processing',
          'paid',
          'due',
          'overdue-7',
          'final',
          'cancelled',
          'stopped',
        ]
          .map(async (stage) => {
            const preview = sample(stage);
            return [stage, { ...preview, html: await brandPortalEmailHtml(preview.html, {}) }];
          }),
      ),
    ),
  };
}
