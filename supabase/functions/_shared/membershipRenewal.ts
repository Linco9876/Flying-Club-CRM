export const membershipLocalDate = (date = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Melbourne', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
export const dayDifference = (a: string, b: string) => Math.round((Date.parse(a.slice(0, 10) + 'T00:00:00Z') - Date.parse(b.slice(0, 10) + 'T00:00:00Z')) / 86400000);
export const dateLabel = (iso: string) => new Date(iso.slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-AU', { timeZone: 'Australia/Melbourne', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
export function renewalStage(today: string, due: string, cancellation: string, upcoming: number[], overdue: number[]) {
  const days = dayDifference(today, due);
  const finalDay = Math.max(0, dayDifference(cancellation, due) - 5);
  if (days >= finalDay) return { key: 'final', sms: true };
  if (days >= 0) {
    const offset = Math.max(0, ...overdue.filter(n => n > 0 && n <= days && n < finalDay));
    return { key: offset ? `overdue-${offset}` : 'due', sms: true };
  }
  const offset = upcoming.filter(n => n > 0 && days >= -n).sort((a,b) => a-b)[0];
  return { key: offset == null ? 'issued' : `upcoming-${offset}`, sms: false };
}
export function membershipFeeIsCovered(invoice: { Status?: string; AmountDue?: number; Total?: number; AmountPaid?: number; AmountCredited?: number }, fee: number, donation: number) {
  if (!['AUTHORISED', 'PAID'].includes(String(invoice.Status).toUpperCase())) return false;
  // Membership is paid first; an optional donation cannot suspend membership rights.
  const total = Number(invoice.Total);
  if (!Number.isFinite(total) || Math.abs(total - fee - donation) > 0.01) return false;
  return Number(invoice.AmountDue) <= donation + 0.005;
}
export function renewalMessage(input: { name: string; stage: string; due: string; cancellation: string; balance: number; url: string; autoRenew: boolean; useCreditFirst: boolean; paymentFailed?: boolean }) {
  const amount = input.balance.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
  const final = input.stage === 'final';
  const due = input.stage === 'due';
  const overdue = input.stage.startsWith('overdue-');
  const subject = final ? 'Final reminder: keep your Bendigo Flying Club membership' : due ? 'Your BFC membership renewal is due today' : overdue ? 'Your BFC membership renewal is overdue' : 'Your Bendigo Flying Club membership renewal';
  const paragraphs = [
    `Hi ${input.name},`,
    final ? `We would be sad to see you go. Your membership will be cancelled on ${dateLabel(input.cancellation)} if your membership fee remains unpaid. You can still pay now to prevent this.` : due ? `Your membership renewal is now due. Please pay the outstanding balance to renew.` : overdue ? `Your membership renewal remains unpaid. Please arrange payment to keep your membership.` : `Your annual membership renewal is ready and is due on ${dateLabel(input.due)}.`,
    `Outstanding invoice balance: ${amount}.`,
    input.autoRenew && !due && !overdue && !final ? `Automatic payment is scheduled for ${dateLabel(input.due)}. ${input.useCreditFirst ? 'Available Xero credit will be applied first, with the remainder collected using your saved payment method.' : 'Your saved payment method will be charged; your Xero credits will not be used automatically.'} You can stop future automatic payments in the portal.` : 'You can choose to use available Xero credit, then choose a payment method for any remaining balance.',
    ...(input.paymentFailed ? ['The last payment attempt failed. Please review your payment method or choose another way to pay.'] : []),
    'You can also make an optional scholarship donation and manage future automatic renewals in the portal.',
    `Review and pay: ${input.url}`,
    'Need help? Contact bfc@bendigoflyingclub.com.au or 0497 977 974.',
  ];
  const escape = (s: string) => s.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
  return { subject, text: paragraphs.join('\n\n'), html: paragraphs.map(p => `<p>${escape(p)}</p>`).join('') + `<p><a href="${escape(input.url)}">Review and pay membership</a></p>`, sms: final ? `Bendigo Flying Club: Your membership will be cancelled on ${dateLabel(input.cancellation)} unless paid. We'd be sad to see you go. Pay now: ${input.url}` : `Bendigo Flying Club: Your membership invoice has ${amount} outstanding${due ? ' and is now due' : ' and is overdue'}. Review/pay: ${input.url}` };
}
