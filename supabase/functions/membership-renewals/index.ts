import { assertBillingActionsEnabled } from '../_shared/billingActions.ts';
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { authenticateAal2AdminOrWorker, corsHeadersForRequest, isAllowedBrowserOrigin } from '../_shared/edgeSecurity.ts';
import { brandPortalEmailHtml } from '../_shared/emailBranding.ts';
import { membershipLocalDate, renewalStage, renewalMessage, dateLabel, dayDifference } from '../_shared/membershipRenewal.ts';

const clean = (v: unknown) => String(v || '').trim();
const check = (result: any) => { if(result.error) throw new Error(result.error.message); return result.data; };
const equal = (a: string,b: string) => { if(!a || a.length!==b.length)return false; let d=0; for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i); return d===0; };
const portal = 'https://portal.bendigoflyingclub.com.au';

async function deliver(admin: any, row: any, user: any) {
  if (row.status !== 'queued') return;
  const recipient = row.channel === 'email' ? clean(user.email) : clean(user.mobile_phone || user.phone).replace(/[\s()-]/g,'').replace(/^0/,'+61');
  const apiKey = clean(Deno.env.get('BREVO_API_KEY'));
  const sender = clean(Deno.env.get('BREVO_SMS_SENDER'));
  if (!recipient || !apiKey || (row.channel==='sms' && !sender)) {
    check(await admin.from('membership_renewal_deliveries').update({status:'failed',attempted_at:new Date().toISOString(),error:!recipient?'Member contact detail is missing':'Message provider is not configured'}).eq('id',row.id));
    return;
  }
  const claimed = check(await admin.from('membership_renewal_deliveries').update({status:'sending',attempted_at:new Date().toISOString()}).eq('id',row.id).eq('status','queued').select('id').maybeSingle());
  if(!claimed) return;
  try {
    const payload = row.payload;
    const response=await fetch(`https://api.brevo.com/v3/${row.channel==='email'?'smtp/email':'transactionalSMS/send'}`, {
      method:'POST', headers:{'api-key':apiKey,'content-type':'application/json'},
      body:JSON.stringify(row.channel==='email'?{
        sender:{email:clean(Deno.env.get('BREVO_SENDER_EMAIL'))||'noreply@bendigoflyingclub.com.au',name:'Bendigo Flying Club'},
        to:[{email:recipient}],subject:payload.subject,htmlContent:await brandPortalEmailHtml(payload.html),textContent:payload.text,
      }:{sender,recipient,content:payload.sms,type:'transactional'}),
    });
    const result=await response.json().catch(()=>({}));
    check(await admin.from('membership_renewal_deliveries').update(response.ok?
      {status:'sent',sent_at:new Date().toISOString(),provider_id:String(result.messageId || result.reference || ''),error:null}:
      {status:'failed',error:clean(result.message)||`Message provider returned ${response.status}`}).eq('id',row.id));
  } catch(error) {
    // An ambiguous network result must not cause duplicate messages on the next run.
    await admin.from('membership_renewal_deliveries').update({status:'unknown',error:clean((error as Error).message)}).eq('id',row.id);
  }
}

async function queueMessage(admin: any, period: any, user: any, stage: string, channel: string, payload: any) {
  const key=`${period.id}:${stage}:${channel}`;
  check(await admin.from('membership_renewal_deliveries').upsert({dedup_key:key,period_id:period.id,user_id:user.id,stage,channel,payload},{onConflict:'dedup_key',ignoreDuplicates:true}));
  let row=check(await admin.from('membership_renewal_deliveries').select('*').eq('dedup_key',key).single());
  if(row.status==='failed' && (!row.attempted_at || Date.parse(row.attempted_at)<Date.now()-3600000)) {
    row=check(await admin.from('membership_renewal_deliveries').update({status:'queued',payload}).eq('id',row.id).eq('status','failed').select('*').maybeSingle())||row;
  }
  await deliver(admin,row,user);
}

Deno.serve(async req => {
  const headers=corsHeadersForRequest(req);
  const json=(body: unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...headers,'Content-Type':'application/json'}});
  if(req.method==='OPTIONS')return new Response(null,{headers});
  if(req.method!=='POST')return json({error:'Method not allowed'},405);
  if(!isAllowedBrowserOrigin(req))return json({error:'Origin not allowed'},403);
  const url=Deno.env.get('SUPABASE_URL')!;
  const admin=createClient(url,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  let leased=false;
  try {
    const body=await req.json();
    if(body.action!=='preview') await assertBillingActionsEnabled(admin);
    const worker=equal(clean(Deno.env.get('PUSH_WORKER_SECRET')),clean(req.headers.get('X-Push-Worker-Secret')));
    if(!worker){const auth=await authenticateAal2AdminOrWorker({req,supabaseUrl:url,anonKey:Deno.env.get('SUPABASE_ANON_KEY')!,adminClient:admin,mfaPurpose:'membership renewal administration'});if(!auth.ok)return json({error:auth.error},auth.status);}
    const settings=check(await admin.from('membership_settings').select('*').eq('id',true).single());
    const readiness={emailConfigured:Boolean(Deno.env.get('BREVO_API_KEY')),smsConfigured:Boolean(Deno.env.get('BREVO_API_KEY')&&Deno.env.get('BREVO_SMS_SENDER')),billingWorkerConfigured:Boolean(Deno.env.get('INTEGRATION_WORKER_SECRET'))};
    if(body.action==='configure'){
      if(worker || typeof body.enabled!=='boolean')return json({error:'Administrator configuration required'},403);
      check(await admin.from('membership_settings').update({renewal_automation_enabled:body.enabled,updated_at:new Date().toISOString()}).eq('id',true));
      return json({updated:true});
    }
    if(body.action==='preview'){
      const members=check(await admin.from('club_memberships').select('id,user_id,membership_class_id,legal_status').eq('legal_status','current'));
      const users=check(await admin.from('users').select('id,name,email,mobile_phone,phone,xero_contact_id'));
      const classes=check(await admin.from('membership_classes').select('*'));
      const periods=check(await admin.from('membership_financial_periods').select('id,membership_id,financial_year_start,fee_disposition,xero_invoice_number,xero_amount_due,renewal_error,billing_sync_status,billing_sync_error').gte('financial_year_start',settings.renewal_automation_start_date));
      const deliveries=check(await admin.from('membership_renewal_deliveries').select('id,user_id,stage,channel,status,error,sent_at').order('created_at',{ascending:false}).limit(500));
      return json({settings,readiness,members:members.map((m:any)=>{const u=users.find((u:any)=>u.id===m.user_id);const c=classes.find((c:any)=>c.id===m.membership_class_id);return {id:m.id,name:u?.name,membershipClass:c?.name,fee:c?.is_fee_exempt?0:c?.annual_fee,exempt:c?.is_fee_exempt,missingEmail:!u?.email,missingPhone:!(u?.mobile_phone||u?.phone),missingXeroLink:!u?.xero_contact_id,periods:periods.filter((p:any)=>p.membership_id===m.id),deliveries:deliveries.filter((d:any)=>d.user_id===m.user_id)};})});
    }
    if(body.action!=='tick')return json({error:'Unknown action'},400);
    leased=check(await admin.rpc('claim_membership_renewal_worker'));
    if(!leased)return json({skipped:'Another renewal worker is running'});
    // Process explicitly requested preference confirmations even before the annual rollout.
    const confirmations=check(await admin.from('membership_renewal_deliveries').select('*').is('period_id',null).eq('status','queued').limit(20));
    for(const row of confirmations){const user=check(await admin.from('users').select('email,mobile_phone,phone').eq('id',row.user_id).single());await deliver(admin,row,user);}
    const today=membershipLocalDate();
    if(!settings.renewal_automation_enabled || today<settings.renewal_automation_start_date)return json({skipped:'Annual automation has not started',starts:settings.renewal_automation_start_date,readiness});
    check(await admin.rpc('prepare_membership_renewals',{p_as_of:today}));
    const secret=clean(Deno.env.get('INTEGRATION_WORKER_SECRET'));
    if(!secret)throw new Error('Integration worker credential is not configured');
    const periods=check(await admin.from('membership_financial_periods').select('*').gte('financial_year_start',settings.renewal_automation_start_date).in('fee_disposition',['invoice_required','invoiced','overdue']).order('renewal_checked_at',{ascending:true,nullsFirst:true}).limit(5));
    const results=[];
    for(const period of periods){
      check(await admin.from('membership_financial_periods').update({renewal_checked_at:new Date().toISOString()}).eq('id',period.id));
      try{
        const membership=check(await admin.from('club_memberships').select('*').eq('id',period.membership_id).single());
        if(membership.legal_status!=='current')continue;
        const user=check(await admin.from('users').select('id,name,email,mobile_phone,phone').eq('id',membership.user_id).single());
        const response=await fetch(`${url}/functions/v1/xero-sync`,{method:'POST',headers:{'Content-Type':'application/json','X-Integration-Worker-Secret':secret},body:JSON.stringify({action:'process-renewal-period',periodId:period.id})});
        const result=await response.json();
        if(!response.ok||result.error)throw new Error(result.error||'Renewal invoice could not be verified');
        if(result.collection?.status==='needs_review')throw new Error(result.collection.reason||'Automatic payment needs staff review');
        const latest=check(await admin.from('membership_financial_periods').select('*').eq('id',period.id).single());
        if(['paid','waived','fee_exempt','ceased'].includes(latest.fee_disposition)){results.push({id:period.id,paid:latest.fee_disposition==='paid'});continue;}
        if(!latest.xero_invoice_id||latest.xero_sync_error)throw new Error('No verified renewal invoice is available');
        const pending=check(await admin.from('xero_invoice_portal_payments').select('id').eq('xero_invoice_id',latest.xero_invoice_id).in('status',['pending','needs_review']).limit(1));
        if(pending.length || result.collection?.status==='processing'){results.push({id:period.id,processing:true});continue;}
        const pref=check(await admin.from('membership_payment_preferences').select('*').eq('user_id',user.id).maybeSingle());
        const cancelDate=membershipLocalDate(new Date(latest.grace_expires_at));
        const stage=renewalStage(today,latest.due_date,cancelDate,settings.renewal_reminder_days_before_due,settings.overdue_reminder_days);
        // On recovery, send only today's applicable reminder, not every missed stage.
        const payload=renewalMessage({name:user.name||'member',stage:stage.key,due:latest.due_date,cancellation:cancelDate,balance:Number(latest.xero_amount_due),url:`${portal}/membership?renewal=${period.id}`,autoRenew:pref?.auto_renew===true,useCreditFirst:pref?.use_credit_first===true,paymentFailed:pref?.last_collection_status==='failed'});
        if(stage.key==='final'){
          const prior=check(await admin.from('membership_renewal_deliveries').select('status,sent_at').eq('period_id',period.id).eq('stage','final').eq('channel','email').maybeSingle());
          if(prior?.status!=='sent' && dayDifference(cancelDate,today)<5){
            const extended=new Date(today+'T00:00:00Z');extended.setUTCDate(extended.getUTCDate()+5);
            const {error}=await admin.from('membership_financial_periods').update({grace_expires_at:extended.toISOString()}).eq('id',period.id);if(error)throw error;
            // Re-read and render with the actual extended deadline on the next tick.
            continue;
          }
        }
        await queueMessage(admin,period,user,stage.key,'email',payload);
        if(stage.sms)await queueMessage(admin,period,user,stage.key,'sms',payload);
        const ceased=check(await admin.rpc('cease_unpaid_renewal',{p_period_id:period.id}));
        if(ceased){
          const text=`Your Bendigo Flying Club membership was cancelled on ${dateLabel(today)} because the renewal fee remained unpaid. We'd be happy to help you return. Contact bfc@bendigoflyingclub.com.au.`;
          await queueMessage(admin,period,user,'cancelled','email',{subject:'BFC membership cancellation confirmation',text,html:`<p>${text}</p>`});
        }
        check(await admin.from('membership_financial_periods').update({renewal_error:null}).eq('id',period.id));
        results.push({id:period.id,stage:stage.key,ceased});
      }catch(error){const message=(error as Error).message;check(await admin.from('membership_financial_periods').update({renewal_error:message}).eq('id',period.id));results.push({id:period.id,error:message});}
    }
    return json({results});
  }catch(error){return json({error:(error as Error).message},500);}
  finally{if(leased)await admin.from('membership_settings').update({renewal_worker_lease_until:null}).eq('id',true);}
});
