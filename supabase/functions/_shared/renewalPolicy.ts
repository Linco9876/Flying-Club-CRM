import { dayDifference, membershipLocalDate, renewalStage } from './membershipRenewal.ts';

export class MemberError extends Error {}
export function requireMember(condition: unknown, message: string): asserts condition {
  if (!condition) throw new MemberError(message);
}
export const cents = (n: unknown) => Math.round(Number(n) * 100);
export const dollars = (n: number) => (n / 100).toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
export const dueReference = (id: string) => 'BFC-' + id.replaceAll('-', '').slice(0, 12).toUpperCase();
export const isMoney = (n: unknown): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= 10000000;
export function available(row: any): number | null {
  if (!row || ![row.overpayment_cents, row.prepayment_cents, row.outstanding_cents].every(isMoney)) return null;
  return Math.max(0, row.overpayment_cents + row.prepayment_cents - row.outstanding_cents);
}
export function orderFor(input: any, offer: any) {
  const { method, credit, gift } = input;
  const { fee, methods, minimum, prepaid } = offer;
  requireMember(isMoney(fee) && fee > 0 && input.fee === fee, 'The fee changed. Review the updated total.');
  requireMember(methods.includes(method), 'Choose an available payment method.');
  requireMember(
    isMoney(gift) && (!gift || (minimum != null && gift >= minimum)),
    'Check your scholarship contribution.',
  );
  requireMember(
    isMoney(credit) && (!credit || (prepaid != null && credit <= prepaid)) && credit <= fee + gift,
    'Your credit changed. Refresh before paying.',
  );
  requireMember((method === 'credit') === (credit === fee + gift), 'Check the amount left to pay.');
  const recurring = input.recurring === true;
  const recurring_gift = input.recurringGift === true;
  const credit_first = input.creditFirst === true;
  requireMember(
    !recurring || (offer.canSave && ['card', 'becs'].includes(method)),
    'Annual payment requires your own authorised payment method.',
  );
  requireMember(
    (!recurring_gift || (recurring && gift > 0)) && (!credit_first || recurring),
    'Check your annual payment choices.',
  );
  return { fee, gift, method, credit, recurring, recurring_gift, credit_first };
}
export function exitAmounts(input: any, balance: number | null) {
  if (balance === null || input.review === true) {
    return { status: 'review', available: null, refund: 0, donation: 0 };
  }
  requireMember(input.available === balance, 'Your balance has changed. Please check the new amount.');
  const donation = input.donation;
  requireMember(isMoney(donation) && donation <= balance, 'Check the donation amount.');
  const refund = balance - donation;
  requireMember(!donation || input.giftConsent === true, 'Confirm the scholarship contribution.');
  if (refund) {
    const { name, bsb, account, confirm } = input.bank || {};
    requireMember(
      typeof name === 'string' && name.trim().length >= 2 && name.length <= 100 && typeof bsb === 'string' &&
        /^\d{6}$/.test(bsb) && typeof account === 'string' && /^\d{5,10}$/.test(account) && confirm === account,
      'Check the account name, BSB and matching account numbers.',
    );
  }
  return { status: balance ? 'requested' : 'complete', available: balance, refund, donation };
}
export function businessDays(start: string, days = 10) {
  const date = new Date(start.slice(0, 10) + 'T12:00:00Z');
  while (days) {
    date.setUTCDate(date.getUTCDate() + 1);
    if (![0, 6].includes(date.getUTCDay())) days--;
  }
  return date.toISOString().slice(0, 10);
}
export function highlights(from: number | null, start: string, rows: any[]) {
  if (!from || +start.slice(0, 4) < Math.max(2028, from)) return;
  const flown = rows.filter((r) =>
    !r.is_test_mode && Number(r.flight_duration) > 0 && (r.aircraft_id || r.private_aircraft_registration)
  );
  const hours = Math.round(flown.reduce((a, b) => a + Number(b.flight_duration), 0) * 10) / 10;
  if (!(hours > 0)) return;
  return {
    hours,
    aircraft:
      new Set(flown.map((r) => r.private_aircraft_registration?.trim().toUpperCase() || r.aircraft_id)).size,
    landings: flown.reduce((a, b) => a + Number(b.landings || 0), 0),
  };
}
export function autoNoticeKey(period: any, pref: any) {
  return [
    'notice',
    cents(period.membership_fee_amount),
    cents(period.scholarship_contribution_amount),
    period.due_date,
    pref.use_credit_first ? 'first' : 'method',
    pref.consent_accepted_at,
  ].join('-');
}
export function noticeAllowsCharge(notice: any, p: any, pref: any, today: string) {
  return !!(pref?.auto_renew && pref.authority_status === 'ready' && pref.consent_accepted_at &&
    pref.stripe_mode === 'live' && notice?.stage === autoNoticeKey(p, pref) && notice?.status === 'sent' &&
    notice.sent_at &&
    notice.delivered_at && !notice.payload?.bounced &&
    Date.parse(notice.sent_at) <= Date.parse(notice.delivered_at) &&
    dayDifference(p.due_date, membershipLocalDate(new Date(notice.delivered_at))) >= 8 && today === p.due_date);
}
export function reminder(today: string, p: any, settings: any, automatic: boolean, abandoned: boolean) {
  const before = dayDifference(p.due_date, today);
  if (automatic && before > 7 && before <= 14) return { key: 'notice', sms: false };
  if (abandoned && before > 1 && before !== 7) return { key: 'abandoned', sms: false };
  return renewalStage(
    today,
    p.due_date,
    membershipLocalDate(new Date(p.grace_expires_at)),
    settings.renewal_reminder_days_before_due,
    settings.overdue_reminder_days,
  );
}
export const portal = 'https://portal.bendigoflyingclub.com.au';
export const renewalUrl = (id: string) => portal + '/membership?renewal=' + encodeURIComponent(id);
export const openStates = ['starting', 'checkout', 'processing', 'posting', 'received', 'review', 'transfer'];
const unlocked = (key: string) => {
  try {
    return Deno.env.get(key) === 'enabled';
  } catch {
    return false;
  }
};
export const deliveryAllowed = () => unlocked('BFC_RENEWAL_DELIVERY');
export const releaseReady = () => unlocked('BFC_RENEWAL_CHECKOUT');
export function check<T = any>(result: { error: any; data: T }): T {
  if (result.error) throw result.error;
  return result.data;
}
export async function audit(
  db: any,
  membership_id: string,
  actor_id: string | null,
  action: string,
  period_id?: string,
) {
  check(await db.from('renewal_activity').insert({ membership_id, actor_id, action, period_id }));
}
export async function bankEnvelope(
  id: string,
  bank: any,
  open = false,
  raw = Deno.env.get('RENEWAL_REFUND_KEY'),
) {
  requireMember(raw, 'Secure bank details are unavailable. Request a staff review instead.');
  const bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const encode = (s: Uint8Array) => btoa(String.fromCharCode(...s));
  const key = await crypto.subtle.importKey('raw', bytes(raw), 'AES-GCM', false, ['encrypt', 'decrypt']);
  const additionalData = new TextEncoder().encode(id);
  if (open) {
    const [iv, cipher] = String(bank).split('.');
    return JSON.parse(
      new TextDecoder().decode(
        await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(iv), additionalData }, key, bytes(cipher)),
      ),
    );
  }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(
    JSON.stringify({ name: bank.name.trim(), bsb: bank.bsb, account: bank.account }),
  );
  return encode(iv) + '.' +
    encode(new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, key, data)));
}
