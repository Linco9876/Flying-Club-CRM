export class ManualMembershipInvoiceError extends Error {}
export function validateManualMembershipInvoice(period: any, membership: any, membershipClass: any, expectedAmount: unknown, dueDate: string, today: string) {
  if (membership.legal_status !== 'current') throw new ManualMembershipInvoiceError('Only current members can be invoiced here.');
  if (membershipClass.is_fee_exempt || !['invoice_required', 'invoiced', 'overdue'].includes(period.fee_disposition)) throw new ManualMembershipInvoiceError('This membership does not need an invoice.');
  if (period.xero_invoice_id) throw new ManualMembershipInvoiceError('An invoice is already linked. Open that invoice instead of creating another.');
  const amount = Number(period.amount_due);
  if (!Number.isFinite(amount) || amount <= 0 || typeof expectedAmount !== 'number' || Math.abs(amount - expectedAmount) > 0.005) throw new ManualMembershipInvoiceError('The membership amount changed. Refresh and review it before confirming.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || !Number.isFinite(Date.parse(dueDate)) || new Date(dueDate).toISOString().slice(0,10) !== dueDate || dueDate < today) throw new ManualMembershipInvoiceError('Choose a valid due date today or later.');
}
export function membershipInvoiceCandidates(invoices: any[], reference: string, contactId: string, since: string, accountCode: string, legacyReference?: string) {
  const active = invoices.filter(i => i.Type === 'ACCREC' && i.Contact?.ContactID === contactId && !['VOIDED','DELETED'].includes(i.Status));
  const exact = active.filter(i => i.Reference === reference || (!!legacyReference && i.Reference === legacyReference));
  const others = active.filter(i => !exact.includes(i) && (() => { const raw=String(i.DateString || i.Date || ''); const ms=/\/Date\((\d+)/.exec(raw)?.[1]; const stamp=ms?new Date(Number(ms)):new Date(raw); return !Number.isFinite(stamp.getTime()) || stamp.toISOString().slice(0,10)>=since; })() &&
    (/membership/i.test(i.Reference || '') || (i.LineItems || []).some((line:any) => /membership|member\s*fee/i.test(line.Description || '') || line.AccountCode === accountCode)));
  return { exact, others };
}
