import { resolveMembershipRevenueMapping } from './membershipBilling.ts';
import { readXeroPages } from './xeroPagedRead.ts';
import { membershipApplicationEmail } from './membershipApplicationEmail.ts';
import { brandPortalEmailHtml } from './emailBranding.ts';
const check=(r:any)=>{if(r.error)throw new Error(r.error.message);return r.data;};
export async function processMembershipApplications({db,ctx,request,searchContacts,linkContact,ensureSalesItem,assertMapping}:any) {
 const settings=check(await db.from('membership_settings').select('*').eq('id',true).single());
 if(!settings.application_invoicing_enabled)return {disabled:true};
 const jobs=check(await db.from('membership_application_billing').select('*').in('status',['queued','processing','invoiced']).lte('next_attempt_at',new Date().toISOString()).order('next_attempt_at').limit(3));
 const results=[];
 for(const job of jobs){
  const token=crypto.randomUUID();
  const locked=check(await db.rpc('claim_membership_invoice',{p_invoice_id:job.application_id,p_token:token}));
  if(!locked)continue;
  try{
   const app=check(await db.from('membership_applications').select('*').eq('id',job.application_id).single());
   if(!['pending','approved','auto_commenced'].includes(app.status)){
    check(await db.from('membership_application_billing').update({status:job.invoice_id?'needs_review':'cancelled',error:job.invoice_id?'Application no longer active. Review the existing invoice; no automatic refund or cancellation performed.':null}).eq('application_id',job.application_id));continue;
   }
   let member=check(await db.from('users').select('id,name,email,phone,mobile_phone,address,xero_contact_id').eq('id',job.user_id).single());
   const authUser=await db.auth.admin.getUserById(member.id);
   if(authUser.error||!authUser.data.user?.email_confirmed_at||authUser.data.user.email?.toLowerCase()!==member.email?.toLowerCase())throw new Error('Verified login email and profile email need review.');
   const merged=check(await db.rpc('merge_verified_portal_guest_history',{p_user_id:member.id}));
   if(merged?.contactCount>0)member=check(await db.from('users').select('id,name,email,phone,mobile_phone,address,xero_contact_id').eq('id',job.user_id).single());
   const cls=check(await db.from('membership_classes').select('*').eq('id',app.membership_class_id).single());
   if(!job.invoice_id)await assertMapping(cls,settings,Number(job.donation_amount));
   const tenant=ctx.connection.tenant_id;
   if(job.tenant_id&&job.tenant_id!==tenant)throw new Error('Application invoice belongs to a different Xero organisation.');
   check(await db.from('membership_application_billing').update({status:'processing',attempts:job.attempts+1,next_attempt_at:new Date(Date.now()+3600000).toISOString(),updated_at:new Date().toISOString()}).eq('application_id',job.application_id));
   let contactId=member.xero_contact_id;
   if(!contactId){
    const matches=await searchContacts(member.email);
    if(matches.length>1)throw new Error('Multiple Xero contacts use this email. An administrator must choose the correct contact.');
    if(matches.length===1){
     const normalise=(v:string)=>String(v||'').normalize('NFKD').replace(/[^a-z0-9]/gi,'').toLowerCase();
     if(normalise(matches[0].Name)!==normalise(member.name))throw new Error('The email matches a Xero contact with a different name. Administrator review is required.');
     contactId=matches[0].ContactID;
    }
    else{
     const result=await request({method:'POST',path:'Contacts',idempotencyKey:`application-contact-${member.id}`,body:{Contacts:[{Name:member.name,EmailAddress:member.email,Phones:[{PhoneType:'MOBILE',PhoneNumber:member.mobile_phone||member.phone||''}],Addresses:[{AddressType:'STREET',AddressLine1:app.residential_address}]}]}});
     if(result?.Contacts?.[0]?.HasValidationErrors)throw new Error('Xero could not create the applicant contact.');
     contactId=result?.Contacts?.[0]?.ContactID;
    }
    if(!contactId)throw new Error('Xero contact was not confirmed.');
    await linkContact(member.id,contactId);
   }
   const contact=(await request({path:`Contacts/${contactId}`}))?.Contacts?.[0];
   if(contact?.ContactStatus!=='ACTIVE')throw new Error('The linked Xero contact is not active.');
   if(job.contact_id&&job.contact_id!==contactId)throw new Error('Applicant Xero contact changed; review before continuing.');
   check(await db.from('membership_application_billing').update({tenant_id:tenant,contact_id:contactId}).eq('application_id',job.application_id));
   const year=`${job.financial_year_start.slice(0,4)}/${job.financial_year_end.slice(2,4)}`;
   const reference=`BFC membership ${year}`;
   let invoice=job.invoice_id?(await request({path:`Invoices/${job.invoice_id}`}))?.Invoices?.[0]:null;
   if(!invoice){
    const invoices=await readXeroPages<any>(async page=>{const r=await request({path:`Invoices?where=${encodeURIComponent(`Contact.ContactID==Guid("${contactId}")`)}&page=${page}&pageSize=100`});if(!Array.isArray(r?.Invoices))throw new Error('Could not check existing invoices.');return r.Invoices;});
    const candidates=invoices.filter(i=>i.Type==='ACCREC'&&i.Contact?.ContactID===contactId&&!['VOIDED','DELETED'].includes(i.Status)&&(i.Reference===reference||i.Reference===`${reference} [${job.application_id}]`));
    const since=new Date(job.financial_year_start+'T00:00:00Z');since.setUTCDate(since.getUTCDate()-45);
    const legacy=invoices.filter(i=>i.Type==='ACCREC'&&i.Contact?.ContactID===contactId&&!['VOIDED','DELETED'].includes(i.Status)&&!candidates.includes(i)&&(/membership/i.test(i.Reference||'')||(i.LineItems||[]).some((l:any)=>/membership/i.test(l.Description||'')))).filter(i=>{const date=String(i.DateString||i.Date||'');const ms=/\/Date\((\d+)/.exec(date)?.[1];const d=ms?new Date(Number(ms)):new Date(date);return !Number.isFinite(d.getTime())||d>=since;});
    if(legacy.length)throw new Error('An existing membership invoice may cover this year. Administrator review is required before invoicing.');
    if(candidates.length>1)throw new Error('Multiple membership invoices exist for this year. Review before continuing.');
    invoice=candidates[0];
    if(!invoice){
     const accounts=(await request({path:'Accounts'}))?.Accounts||[];
     const account=(code:string,scholarship=false)=>{const a=accounts.find((a:any)=>a.Code===code&&a.Status==='ACTIVE'&&(scholarship?['REVENUE','SALES','OTHERINCOME','CURRLIAB']:['REVENUE','SALES','OTHERINCOME']).includes(a.Type));if(!a?.TaxType)throw new Error('Membership or scholarship account/tax mapping needs review.');return a;};
     const a=account(cls.xero_account_code);
     const mapping=resolveMembershipRevenueMapping({membershipClass:cls,settings});
     await ensureSalesItem({code:mapping.membershipItemCode,name:`${cls.name} BFC Membership`,description:`${cls.name} Bendigo Flying Club annual membership`,accountCode:a.Code});
     const lines=[{ItemCode:mapping.membershipItemCode,Description:`${cls.name} Bendigo Flying Club membership ${year}`,Quantity:1,UnitAmount:Number(job.fee_amount),AccountCode:a.Code,TaxType:a.TaxType}];
     if(Number(job.donation_amount)>0){const d=account(settings.xero_scholarship_account_code,true);await ensureSalesItem({code:mapping.scholarshipItemCode,name:'BFC Scholarship Contribution',description:'Optional Bendigo Flying Club scholarship contribution',accountCode:d.Code});lines.push({ItemCode:mapping.scholarshipItemCode,Description:`Optional scholarship contribution ${year}`,Quantity:1,UnitAmount:Number(job.donation_amount),AccountCode:d.Code,TaxType:d.TaxType});}
     await assertMapping(cls,settings,Number(job.donation_amount),lines);
     invoice=(await request({method:'POST',path:'Invoices',idempotencyKey:`membership-application-${job.application_id}`,body:{Invoices:[{Type:'ACCREC',Contact:{ContactID:contactId},Status:'AUTHORISED',CurrencyCode:'AUD',Date:new Intl.DateTimeFormat('en-CA',{timeZone:'Australia/Sydney',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(job.created_at)),DueDate:job.due_date,Reference:reference,LineAmountTypes:'Inclusive',LineItems:lines}]}}))?.Invoices?.[0];
    }
   }
   if(!invoice?.InvoiceID||invoice.HasValidationErrors||invoice.Contact?.ContactID!==contactId||invoice.Type!=='ACCREC'||invoice.CurrencyCode!=='AUD'||!['AUTHORISED','PAID'].includes(invoice.Status)||Number(invoice.Total)!==Number(job.amount)||typeof invoice.AmountDue!=='number'||!Number.isFinite(invoice.AmountDue))throw new Error('Membership invoice details need review.');
   let online=job.online_invoice_url;
   if(!online){const value=(await request({path:`Invoices/${invoice.InvoiceID}/OnlineInvoice`}))?.OnlineInvoices?.[0]?.OnlineInvoiceUrl;const u=value?new URL(value):null;if(!u||u.protocol!=='https:'||!(u.hostname==='xero.com'||u.hostname.endsWith('.xero.com')))throw new Error('Xero invoice link was not confirmed.');online=u.toString();}
   check(await db.from('membership_application_billing').update({status:'invoiced',invoice_id:invoice.InvoiceID,invoice_number:invoice.InvoiceNumber,invoice_status:invoice.Status,amount_outstanding:invoice.AmountDue,invoice_evidence:invoice,online_invoice_url:online,error:null,next_attempt_at:new Date(Date.now()+6*3600000).toISOString(),updated_at:new Date().toISOString()}).eq('application_id',job.application_id));
   check(await db.rpc('attach_membership_application_invoice',{p_application_id:job.application_id}));
   if(['queued','failed'].includes(job.email_status)){
    const key=Deno.env.get('BREVO_API_KEY');if(!key)throw new Error('Membership email service is not configured.');
    const message=membershipApplicationEmail({name:member.name,membershipClass:cls.name,year,invoiceNumber:invoice.InvoiceNumber,amount:Number(job.amount),dueDate:job.due_date});
    check(await db.from('membership_application_billing').update({email_status:'sending'}).eq('application_id',job.application_id));
    try{
     const response=await fetch('https://api.brevo.com/v3/smtp/email',{method:'POST',headers:{'api-key':key,'content-type':'application/json'},body:JSON.stringify({sender:{email:Deno.env.get('BREVO_SENDER_EMAIL')||'noreply@bendigoflyingclub.com.au',name:'Bendigo Flying Club'},to:[{email:member.email,name:member.name}],subject:message.subject,htmlContent:await brandPortalEmailHtml(message.html),textContent:message.text})});
     const payload=await response.json().catch(()=>({}));
     if(!response.ok){check(await db.from('membership_application_billing').update({email_status:'failed',error:'Email provider rejected delivery; administrator review required.'}).eq('application_id',job.application_id));}
     else{
      check(await db.from('membership_application_billing').update({email_status:'sent',email_provider_id:payload.messageId,emailed_at:new Date().toISOString()}).eq('application_id',job.application_id));
      check(await db.from('membership_status_events').insert({application_id:job.application_id,user_id:job.user_id,event_type:'application_invoice_emailed',details:{invoiceNumber:invoice.InvoiceNumber,amount:job.amount,providerId:payload.messageId,approvalUnchanged:true}}));
     }
    }catch(_error){await db.from('membership_application_billing').update({email_status:'unknown',error:'Email delivery outcome is uncertain. Review before resending.'}).eq('application_id',job.application_id);}
   }
   results.push({applicationId:job.application_id,invoiceNumber:invoice.InvoiceNumber});
  }catch(error){
   const message=error instanceof Error?error.message:String(error);
   // Retry transient failures with stable Xero idempotency; stop after five attempts.
   const review=/review|multiple|different|changed|not active/i.test(message)||job.attempts>=4;
   await db.from('membership_application_billing').update({status:review?'needs_review':'queued',error:message,next_attempt_at:new Date(Date.now()+3600000).toISOString(),updated_at:new Date().toISOString()}).eq('application_id',job.application_id);
   results.push({applicationId:job.application_id,error:message});
  }finally{await db.from('membership_invoice_locks').delete().eq('invoice_id',job.application_id).eq('token',token);}
 }
 return {processed:results.length,results};
}
