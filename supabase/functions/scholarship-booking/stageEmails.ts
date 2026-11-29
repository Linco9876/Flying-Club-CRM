import { scholarshipTags,recordScholarshipResponse } from './emailActivity.ts';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { buildScholarshipStageEmail } from '../_shared/scholarshipStageEmail.ts';
import { brandPortalEmailHtml } from '../_shared/emailBranding.ts';

export async function processStageEmails(admin:SupabaseClient){
  const rpc=async(action:string,id?:string,attempt?:number)=>{
    const {data,error}=await admin.rpc('scholarship_stage_email_worker',{action,delivery_id:id||null,attempt:attempt??null});
    if(error)throw error;
    return data;
  };
  const deliveries=await rpc('claim');
  // Bounded concurrency keeps the combined itinerary/stage worker within its runtime limit.
  for(let start=0;start<deliveries.length;start+=5){
    await Promise.all(deliveries.slice(start,start+5).map(async(d:{id:string;attempts:number})=>{
      try{
        const payload=await rpc('validate',d.id,d.attempts);
        if(!payload)return; // Finished, rescheduled, unpublished or closed since claim.
        const email=buildScholarshipStageEmail(payload);
        const response=await fetch('https://api.brevo.com/v3/smtp/email',{
          method:'POST',signal:AbortSignal.timeout(15_000),
          headers:{'api-key':Deno.env.get('BREVO_API_KEY')||'','Content-Type':'application/json'},
          body:JSON.stringify({
            sender:{email:Deno.env.get('BREVO_SENDER_EMAIL')||'no-reply@bendigoflyingclub.com.au',name:'Bendigo Flying Club'},
            to:[{email:payload.email,name:payload.name||'Applicant'}],replyTo:{email:payload.contact_email,name:'Bendigo Flying Club'},
            subject:email.subject,htmlContent:await brandPortalEmailHtml(email.html),textContent:email.text,
            headers:{idempotencyKey:d.id},tags:scholarshipTags(d.id),
          }),
        });
        await recordScholarshipResponse(admin,d.id,response);
        await rpc('sent',d.id,d.attempts);
      }catch(error){
        console.error('Scholarship stage email failed',d.id,error);
        await rpc('failed',d.id,d.attempts);
      }
    }));
  }
}
