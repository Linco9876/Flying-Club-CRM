import { flightCreditPlan } from './flightBillingPolicy.ts';
const clean=(value:unknown)=>String(value || '').trim();
const money=(value:unknown)=>Math.round(Number(value || 0)*100)/100;
export const runScopedFlightBilling = async (adminClient: any, ctx: any, actorId: string | null, deps: any) => {
  const {getFlightLog,splitPaymentLimit,fetchContactCreditItems,createOrUpdateFlightInvoice,getXeroInvoice,applyFlightPayments}=deps;
  const {data: controls,error: controlError}=await adminClient.from('financial_operation_controls').select('*').eq('id',true).single();
  if(controlError)throw controlError;
  if(!controls.flight_invoicing_enabled)return {disabled:true};
  if(!ctx.connection.posting_enabled || !ctx.connection.expected_tenant_id || ctx.connection.tenant_id!==ctx.connection.expected_tenant_id)throw new Error('Flight billing requires the verified BFC Xero organisation.');
  const {data: jobs,error: leaseError}=await adminClient.rpc('lease_scoped_flight_billing',{p_worker_id:actorId || 'flight-billing-worker'});
  if(leaseError)throw leaseError;
  const job=jobs?.[0]; if(!job)return {processed:false};
  let uncertainFinancialWrite = false;
  const scopedCtx={...ctx,settings:{...ctx.settings,tax_type:'OUTPUT'},flightOnlyBilling:true};
  try {
    const {data: mapping,error: mappingError}=await adminClient.from('xero_mapping_versions').select('status,effective_from,tenant_id').eq('id',job.mapping_version_id).maybeSingle();
    if(mappingError)throw mappingError;
    if(mapping?.status!=='approved' || mapping.tenant_id!==ctx.connection.tenant_id || !mapping.effective_from || new Date(mapping.effective_from).getTime()>Date.now())throw new Error('An approved, effective flight accounting mapping is required.');
    let flight=await getFlightLog(adminClient,job.entity_id);
    if(flight.is_test_mode || flight.stripe_mode==='test')throw new Error('Test flights cannot create live Xero invoices.');
    if(flight.financial_capture_suppressed || new Date(flight.created_at)<new Date(controls.flight_billing_enabled_at))throw new Error('Historical or suppressed flight billing is not enabled.');
    await splitPaymentLimit(adminClient,flight.id);
    const choice=flight.flight_billing_choice || 'other';
    const {data: prepaidMethod,error: prepaidMethodError}=await adminClient.from('payment_methods').select('id').eq('system_key','pilot_account').eq('active',true).maybeSingle();
    if(prepaidMethodError)throw prepaidMethodError;
    const splitCap=flight.charge_split_status==='approved' && prepaidMethod ? (await splitPaymentLimit(adminClient,flight.id,prepaidMethod.id))!/100 : null;
    const wantsCredit=['prepaid','pending_topup','payg_credit'].includes(choice) || (splitCap!==null && splitCap>0);
    const student=Array.isArray(flight.student)?flight.student[0]:flight.student;
    const contactId=clean(student?.xero_contact_id);
    let available=0;
    if(wantsCredit && controls.flight_prepaid_allocation_enabled){
      if(!contactId)throw new Error('Link this member to their existing Xero contact before using prepaid credit.');
      available=money((await fetchContactCreditItems(scopedCtx,contactId)).reduce((sum:number,c:any)=>sum+c.amount,0));
      flightCreditPlan({choice,available,invoiceDue:money(flight.calculated_cost),cost:money(flight.calculated_cost),hasInvoice:Boolean(flight.xero_invoice_id),enabled:true,splitCap});
    }
    if(!flight.xero_invoice_id){
      uncertainFinancialWrite = true;
      await createOrUpdateFlightInvoice(adminClient,scopedCtx,flight.id);
      flight=await getFlightLog(adminClient,flight.id);
      uncertainFinancialWrite = false;
    }
    const invoice=await getXeroInvoice(scopedCtx,flight.xero_invoice_id);
    if(!['AUTHORISED','PAID'].includes(clean(invoice?.Status)) || Math.abs(money(invoice.Total)-money(flight.calculated_cost))>0.01 || (wantsCredit && invoice?.Contact?.ContactID!==contactId))throw new Error('Invoice details changed. Administrator reconciliation is required.');
    const due=money(invoice.AmountDue);
    if(wantsCredit && controls.flight_prepaid_allocation_enabled && due>0.005 && available>0.005 && (splitCap === null || splitCap > 0.005)){
      const {amount}=flightCreditPlan({choice,available,invoiceDue:due,cost:money(flight.calculated_cost),hasInvoice:true,enabled:true,splitCap});
      const key=`flight-credit:${flight.id}:${Math.round(due*100)}`;
      const {data: previous,error: previousError}=await adminClient.from('account_transactions').select('id,xero_sync_status').eq('flight_credit_attempt_key',key).maybeSingle();
      if(previousError)throw previousError;
      if(!previous){
        const {data: method,error: methodError}=await adminClient.from('payment_methods').select('id').eq('system_key','pilot_account').eq('active',true).single();
        if(methodError)throw methodError;
        const {error: receiptError}=await adminClient.from('account_transactions').insert({user_id:flight.student_id,type:'flight_charge',amount,description:'Verified Xero credit requested for flight invoice',flight_log_id:flight.id,payment_method_id:method.id,verified_status:'pending',flight_credit_attempt_key:key});
        if(receiptError)throw receiptError;
      }
      uncertainFinancialWrite = true;
      await applyFlightPayments(adminClient,scopedCtx,flight.id);
      uncertainFinancialWrite = false;
    }
    const updated=await getXeroInvoice(scopedCtx,flight.xero_invoice_id);
    const paid=updated.Status==='PAID' && money(updated.AmountDue)<=0.005;
    const waiting=choice==='pending_topup' && !paid;
    const {error: updateError}=await adminClient.from('flight_logs').update({payment_status:paid?'paid':'pending',xero_invoice_status:updated.Status,xero_sync_status:waiting?'queued':'synced',xero_sync_error:waiting?'Offline top-up declared; awaiting verified Xero credit.':null}).eq('id',flight.id);
    if(updateError)throw updateError;
    const {error: queueError}=await adminClient.from('xero_sync_queue').update({status:waiting?'pending':'synced',next_attempt_at:new Date(Date.now()+6*60*60*1000).toISOString(),processed_at:waiting?null:new Date().toISOString(),last_error:waiting?'Top-up awaiting verification in Xero.':null,result:{invoiceId:flight.xero_invoice_id,amountDue:updated.AmountDue,choice},lease_expires_at:null,updated_at:new Date().toISOString()}).eq('id',job.id);
    if(queueError)throw queueError;
    return {processed:true,invoiceId:flight.xero_invoice_id,paid,awaitingTopup:waiting};
  } catch(error) {
    const message=error instanceof Error?error.message:String(error);
    const retryable=!uncertainFinancialWrite && Number(job.attempts || 1)<5 && /rate limit|paus|timeout|temporar|network|fetch failed|HTTP 50[234]/i.test(message);
    const retryAt=new Date(Date.now()+5*60*1000).toISOString();
    await adminClient.from('xero_sync_queue').update({status:retryable?'pending':'needs_review',next_attempt_at:retryAt,last_error:message,lease_expires_at:null,updated_at:new Date().toISOString()}).eq('id',job.id);
    await adminClient.from('flight_logs').update({xero_sync_status:retryable?'queued':'needs_review',xero_sync_error:message}).eq('id',job.entity_id);
    return {
      processed:false,
      needsReview:!retryable,
      retryScheduled:retryable,
      error:retryable ? 'Flight billing will retry.' : 'Flight billing requires review in the Xero sync queue.',
    };
  }
};
