import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { safetyReportOrganisationEmail } from '../_shared/safetyReportEmail.ts';
import { brandPortalEmailHtml } from '../_shared/emailBranding.ts';
import { selectSafetyEmailAttachments, encodeSafetyAttachment } from '../_shared/safetyEmailAttachments.ts';

Deno.serve(async (req: Request) => {
  const json = (body: unknown, status=200) => new Response(JSON.stringify(body), {status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
  const secret=Deno.env.get('PUSH_WORKER_SECRET');
  if (req.method!=='POST' || !secret || req.headers.get('X-Push-Worker-Secret')!==secret) return json({error:'Unauthorised'},401);
  const admin=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
  try {
    const {data:org,error:orgError}=await admin.from('organisation_settings').select('contact_email,club_name,timezone').limit(1).single();
    if(orgError) throw orgError;
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(org.contact_email)) throw new Error('Organisation contact email is not configured');
    const apiKey=Deno.env.get('BREVO_API_KEY');
    if(!apiKey) throw new Error('Email delivery is not configured');
    const cutoff=new Date(Date.now()-5*60*1000).toISOString();
    const {data:pending,error}=await admin.from('safety_report_email_outbox').select('*').is('sent_at',null).not('ready_at','is',null).lte('ready_at',new Date().toISOString()).or(`claimed_at.is.null,claimed_at.lt.${cutoff}`).order('created_at').limit(5);
    if(error) throw error;
    let sent=0;
    for(const item of pending || []) {
      const {data:claim,error:claimError}=await admin.from('safety_report_email_outbox').update({claimed_at:new Date().toISOString(),attempts:item.attempts+1,recipient_email:org.contact_email}).eq('report_id',item.report_id).eq('delivery_id',item.delivery_id).not('ready_at','is',null).is('sent_at',null).or(`claimed_at.is.null,claimed_at.lt.${cutoff}`).select('report_id').maybeSingle();
      if(claimError) throw claimError;
      if(!claim) continue;
      try {
        const report=item.report_snapshot;
        const {data:reporter,error:reporterError}=await admin.from('users').select('name').eq('id',report.reporter_id).single();
        if(reporterError) throw reporterError;
        let aircraft='';
        if(report.aircraft_id) {
          const {data,error}=await admin.from('aircraft').select('registration').eq('id',report.aircraft_id).maybeSingle();
          if(error) throw error;
          aircraft=data?.registration || '';
        }
        const message=safetyReportOrganisationEmail(report,reporter.name,aircraft,org.timezone || 'Australia/Sydney','https://portal.bendigoflyingclub.com.au');
        const {data:files,error:filesError}=await admin.from('safety_report_attachments').select('id,filename,storage_path,size_bytes').eq('report_id',item.report_id).order('created_at').order('id');
        if(filesError) throw filesError;
        const {attached,linked}=selectSafetyEmailAttachments(files || []);
        const attachments=[];
        for(const file of attached) {
          const {data:blob,error:downloadError}=await admin.storage.from('safety-report-files').download(file.storage_path);
          if(downloadError || !blob) throw downloadError || new Error('Attachment download failed');
          attachments.push({name:file.filename,content:encodeSafetyAttachment(await blob.arrayBuffer())});
        }
        const escape=(value:string)=>value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
        if(files?.length) {
          const summary=[...attached.map(f=>`${f.filename} — attached`),...linked.map(f=>`${f.filename} — available in the secure portal (email size or format limit)`)];
          message.text+='\n\nSupporting files\n'+summary.join('\n');
          message.html+='<h2>Supporting files</h2><ul>'+summary.map(line=>`<li>${escape(line)}</li>`).join('')+'</ul><p><a href="https://portal.bendigoflyingclub.com.au/safety">Open the report to access all files</a> (staff login required).</p>';
        }
        const response=await fetch('https://api.brevo.com/v3/smtp/email',{method:'POST',signal:AbortSignal.timeout(15000),headers:{'api-key':apiKey,'Content-Type':'application/json'},body:JSON.stringify({
          sender:{email:Deno.env.get('BREVO_SENDER_EMAIL') || 'no-reply@bendigoflyingclub.com.au',name:org.club_name},
          // Only the server-configured organisation address receives this confidential email.
          to:[{email:org.contact_email,name:org.club_name}],subject:message.subject,
          htmlContent:await brandPortalEmailHtml(message.html),textContent:message.text,headers:{idempotencyKey:item.delivery_id},
          ...(attachments.length ? {attachment:attachments} : {}),
        })});
        if(!response.ok) throw new Error(`Email delivery failed (${response.status})`);
        const {error:saveError}=await admin.from('safety_report_email_outbox').update({sent_at:new Date().toISOString(),last_error:null}).eq('report_id',item.report_id);
        if(saveError) throw saveError;
        sent++;
      } catch(error) {
        await admin.from('safety_report_email_outbox').update({claimed_at:null,last_error:error instanceof Error ? error.message : 'Delivery failed'}).eq('report_id',item.report_id);
      }
    }
    return json({sent});
  } catch(error) { return json({error:error instanceof Error ? error.message : 'Delivery failed'},500); }
});
