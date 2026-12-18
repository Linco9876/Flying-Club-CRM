import { assertNoXeroCreditCorrection, claimXeroCreditContact } from './xeroCreditCorrectionLock.ts';
import { ManualMembershipCreditError, creditMoney, loadMembershipCredits, planMembershipCredit, validateMembershipCreditInvoice } from './manualMembershipCredit.ts';

// This action never creates an invoice, charges a card or queues automatic billing.
export async function manualMembershipCreditAction({db, body, actorId, tenantId, request, getPeriod, getMember, syncInvoice, today}: any) {
  if (!actorId || !/^[0-9a-f-]{36}$/i.test(body.periodId || '')) throw new ManualMembershipCreditError('Administrator and membership period are required.');
  const {period,membership}=await getPeriod(body.periodId);
  if (membership.legal_status !== 'current' || ['waived','fee_exempt','ceased'].includes(period.fee_disposition)) throw new ManualMembershipCreditError('This membership is not eligible for prepaid credit.');
  const member=await getMember(membership.user_id);
  const invoiceId=period.xero_invoice_id, contactId=member.xero_contact_id;
  if (!invoiceId || !contactId) throw new ManualMembershipCreditError('Link a membership invoice and Xero contact first.');
  const readInvoice=async()=>{
    const response=await request({path:`Invoices/${encodeURIComponent(invoiceId)}`});
    const invoice=response?.Invoices?.[0];
    validateMembershipCreditInvoice(invoice,period,contactId,tenantId);
    return invoice;
  };
  const checkPending=async()=>{
    const {data:payments,error:paymentError}=await db.from('xero_invoice_portal_payments').select('id,status,xero_payment_id').eq('xero_invoice_id',invoiceId).in('status',['pending','needs_review','paid']);
    if(paymentError)throw paymentError;
    if(payments?.some((p:any)=>p.status!=='paid'||!p.xero_payment_id))throw new ManualMembershipCreditError('An existing payment is pending or not yet reconciled with Xero. Resolve it before applying prepaid credit.');
    const {data:cases,error:caseError}=await db.from('payment_reconciliation_cases').select('id').eq('invoice_id',invoiceId).eq('status','open').limit(1);
    if(caseError)throw caseError;
    if(cases?.length)throw new ManualMembershipCreditError('A refund or dispute needs reconciliation before applying prepaid credit.');
    const {data,error}=await db.from('manual_membership_credit_requests').select('id').eq('tenant_id',tenantId).eq('invoice_id',invoiceId).in('status',['processing','needs_review']).limit(1);
    if(error)throw error;
    if(data?.length)throw new ManualMembershipCreditError('A previous credit application is pending or needs reconciliation. Review its history in Xero before applying more credit.');
  };
  if (body.action === 'preview-membership-credit') {
    await assertNoXeroCreditCorrection(db, contactId);
    await checkPending();
    const invoice=await readInvoice();
    const credits=await loadMembershipCredits(request,contactId);
    const available=Math.round(credits.reduce((s,c)=>s+c.amount,0)*100)/100;
    return {requestId:crypto.randomUUID(),invoiceId,invoiceNumber:invoice.InvoiceNumber,amountDue:invoice.AmountDue,availableCredit:available,maximumAmount:Math.min(invoice.AmountDue,available)};
  }
  if(body.confirm!==true || !/^[0-9a-f-]{36}$/i.test(body.requestId || ''))throw new ManualMembershipCreditError('Preview and confirm the credit application first.');
  const {data:previous,error:previousError}=await db.from('manual_membership_credit_requests').select('*').eq('id',body.requestId).maybeSingle();
  if(previousError)throw previousError;
  if(previous){
    if(previous.period_id!==period.id || previous.tenant_id!==tenantId || previous.contact_id!==contactId || previous.invoice_id!==invoiceId || Number(previous.amount)!==body.amount)throw new ManualMembershipCreditError('This confirmation belongs to different payment details.');
    if(previous.status==='succeeded')return previous.result;
    throw new ManualMembershipCreditError('This application was already started. Review its saved history before retrying.');
  }
  const token=crypto.randomUUID();
  const {data:locked,error:lockError}=await db.rpc('claim_membership_invoice',{p_invoice_id:invoiceId,p_token:token});
  if(lockError)throw lockError;
  if(!locked)throw new ManualMembershipCreditError('This invoice is being updated. Please wait and refresh.');
  let releaseCredit: (() => Promise<void>) | undefined;
  let started=false;
  const allocations:any[]=[];
  try {
    releaseCredit = await claimXeroCreditContact(db, contactId);
    await assertNoXeroCreditCorrection(db, contactId);
    await checkPending();
    const invoice=await readInvoice();
    if(invoice.InvoiceID!==body.invoiceId || creditMoney(body.expectedDue)!==invoice.AmountDue)throw new ManualMembershipCreditError('The invoice balance changed. Refresh the preview and confirm again.');
    const credits=await loadMembershipCredits(request,contactId);
    const plan=planMembershipCredit(credits,body.amount,invoice.AmountDue);
    const {error:insertError}=await db.from('manual_membership_credit_requests').insert({id:body.requestId,period_id:period.id,tenant_id:tenantId,invoice_id:invoiceId,contact_id:contactId,actor_id:actorId,amount:body.amount,expected_due:invoice.AmountDue,plan});
    if(insertError)throw insertError;
    started=true;
    const audit=async(event:string,details:any)=>{
      const {error}=await db.from('membership_status_events').insert({membership_id:membership.id,user_id:membership.user_id,event_type:event,actor_id:actorId,details:{requestId:body.requestId,periodId:period.id,invoiceId,invoiceNumber:invoice.InvoiceNumber,...details}});
      if(error)throw error;
    };
    await audit('manual_membership_credit_requested',{amount:body.amount,previousAmountDue:invoice.AmountDue,plan});
    for(const credit of plan){
      const collection=credit.kind==='overpayment'?'Overpayments':'Prepayments';
      const result=await request({method:'PUT',path:`${collection}/${encodeURIComponent(credit.id)}/Allocations`,idempotencyKey:`membership-credit-${body.requestId}-${credit.id}`,body:{Allocations:[{Invoice:{InvoiceID:invoiceId},Amount:credit.amount,Date:today}]}});
      const allocation=result?.Allocations?.[0];
      if(!allocation?.AllocationID || allocation.HasValidationErrors || allocation.Invoice?.InvoiceID!==invoiceId || creditMoney(allocation.Amount)!==credit.amount)throw new ManualMembershipCreditError('Xero did not confirm the credit allocation. Reconcile before retrying.');
      allocations.push({...credit,allocationId:allocation.AllocationID,evidence:allocation});
      const {error}=await db.from('manual_membership_credit_requests').update({allocations}).eq('id',body.requestId);
      if(error)throw error;
    }
    const updated=await readInvoice();
    if(Math.abs(updated.AmountDue-(invoice.AmountDue-body.amount))>0.005)throw new ManualMembershipCreditError('The resulting invoice balance needs reconciliation.');
    const synced=await syncInvoice(period.id,updated);
    const result={...synced,applied:body.amount,remaining:updated.AmountDue,requestId:body.requestId};
    await audit('manual_membership_credit_applied',{amount:body.amount,remaining:updated.AmountDue,allocations});
    const {error}=await db.from('manual_membership_credit_requests').update({status:'succeeded',result,completed_at:new Date().toISOString()}).eq('id',body.requestId);
    if(error)throw error;
    return result;
  } catch(error) {
    if(started){
      const message=error instanceof Error?error.message:String(error);
      await db.from('manual_membership_credit_requests').update({status:'needs_review',allocations,error:message}).eq('id',body.requestId);
      await db.from('membership_status_events').insert({membership_id:membership.id,user_id:membership.user_id,event_type:'manual_membership_credit_needs_review',actor_id:actorId,details:{requestId:body.requestId,invoiceId,error:message,allocations}});
      throw new ManualMembershipCreditError('Credit application needs review. Some credit may already have been applied in Xero. Further applications are blocked until reconciled. '+message);
    }
    throw error;
  } finally {
    try {
      await releaseCredit?.();
    } finally {
      await db.from('membership_invoice_locks').delete().eq('invoice_id',invoiceId).eq('token',token);
    }
  }
}
