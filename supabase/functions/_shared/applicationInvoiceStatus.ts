const check = (result: any) => { if (result.error) throw result.error; return result.data; };
export async function refreshApplicationInvoiceStatus({ db, ctx, applicationId, caller, request }: any) {
 const load = async () => check(await db.from('membership_application_billing').select('*').eq('application_id', applicationId).maybeSingle());
 let job = await load();
 if (!job || (job.user_id !== caller.userId && !caller.isStaff)) throw Object.assign(new Error('Application not found or access denied.'), {status: 403});
 if (!job.invoice_id) return {refreshed: false};
 if (job.tenant_id !== ctx.connection.tenant_id) throw new Error('Application invoice belongs to a different Xero organisation.');
 const fresh = () => job.invoice_last_checked_at && Date.now() - new Date(job.invoice_last_checked_at).getTime() < 60_000;
 if (fresh()) return {refreshed: false, checkedAt: job.invoice_last_checked_at};
 const token = crypto.randomUUID();
 if (!check(await db.rpc('claim_membership_invoice', {p_invoice_id: applicationId, p_token: token}))) return {refreshed: false, checking: true};
 try {
  job = await load();
  if (fresh()) return {refreshed: false, checkedAt: job.invoice_last_checked_at};
  const invoice = (await request({path: `Invoices/${encodeURIComponent(job.invoice_id)}`}))?.Invoices?.[0];
  if (!invoice || invoice.InvoiceID !== job.invoice_id || invoice.Contact?.ContactID !== job.contact_id || invoice.Type !== 'ACCREC' || invoice.CurrencyCode !== 'AUD' || typeof invoice.AmountDue !== 'number' || !Number.isFinite(invoice.AmountDue) || invoice.AmountDue < 0 || Number(invoice.Total) !== Number(job.amount) || !['AUTHORISED','PAID','VOIDED','DELETED'].includes(invoice.Status)) throw new Error('The linked invoice details need staff review.');
  const now = new Date().toISOString();
  const changed = job.invoice_status !== invoice.Status || Number(job.amount_outstanding) !== invoice.AmountDue;
  const invalid = ['VOIDED','DELETED'].includes(invoice.Status);
  check(await db.from('membership_application_billing').update({invoice_status: invoice.Status, amount_outstanding: invoice.AmountDue, invoice_evidence: invoice, invoice_last_checked_at: now, updated_at: now, ...(invalid ? {status:'needs_review',error:'The linked invoice was voided or deleted in Xero. Please review.'} : {})}).eq('application_id', applicationId));
  if (!invalid) check(await db.rpc('attach_membership_application_invoice', {p_application_id: applicationId}));
  if (changed) check(await db.from('membership_status_events').insert({application_id: applicationId, user_id: job.user_id, event_type:'application_invoice_status_refreshed', details:{invoiceNumber:job.invoice_number, previousStatus:job.invoice_status, status:invoice.Status, amountOutstanding:invoice.AmountDue, source:'Xero', approvalUnchanged:true}}));
  return {refreshed:true, checkedAt:now};
 } finally {
  await db.from('membership_invoice_locks').delete().eq('invoice_id', applicationId).eq('token', token);
 }
}
