import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { buildScholarshipEmail } from '../_shared/scholarshipEmail.ts';
import { buildScholarshipStageEmail } from '../_shared/scholarshipStageEmail.ts';
import { brandPortalEmailHtml } from '../_shared/emailBranding.ts';
import { scholarshipTags,recordScholarshipResponse } from './emailActivity.ts';

export async function processScholarshipResends(admin:SupabaseClient){
 const rpc=async(action:string,p:object={})=>{const {data,error}=await admin.rpc('scholarship_email_resend',{action,p});if(error)throw error;return data;};
 const deliveries=await rpc('claim');
 for(let start=0;start<deliveries.length;start+=5){
   await Promise.all(deliveries.slice(start,start+5).map(async(d:{id:string;attempts:number})=>{
     const p={id:d.id,attempt:d.attempts};
     try{
       const content=await rpc('validate',p);if(!content)return;
       const email=content.type==='stage'?buildScholarshipStageEmail(content.payload):buildScholarshipEmail(content.payload);
       const response=await fetch('https://api.brevo.com/v3/smtp/email',{
         method:'POST',signal:AbortSignal.timeout(15000),headers:{'api-key':Deno.env.get('BREVO_API_KEY')||'','Content-Type':'application/json'},
         body:JSON.stringify({sender:{email:Deno.env.get('BREVO_SENDER_EMAIL')||'no-reply@bendigoflyingclub.com.au',name:'Bendigo Flying Club'},
           to:[{email:content.payload.email,name:content.payload.name||'Applicant'}],replyTo:{email:content.payload.contact_email,name:'Bendigo Flying Club'},
           subject:email.subject,htmlContent:await brandPortalEmailHtml(email.html),textContent:email.text,
           headers:{idempotencyKey:d.id},tags:scholarshipTags(d.id)}),
       });
       await recordScholarshipResponse(admin,d.id,response);await rpc('sent',p);
     }catch(error){console.error('Scholarship resend failed',d.id,error);await rpc('failed',p);}
   }));
 }
}
