import {brandPortalEmailHtml} from "../_shared/emailBranding.ts";
import {scholarshipSignInEmail} from "../_shared/scholarshipStageEmail.ts";
import { scholarshipTags,recordScholarshipResponse,scholarshipEmailActivity } from './emailActivity.ts';
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { authenticateAal2AdminOrWorker } from "../_shared/edgeSecurity.ts";
import { randomInt } from "node:crypto";

const adminOps = new Set(['email-resend','email-activity','email-events','email-sync','clock-preview','program-admin','program-save','material-upload','material-preview','trial-assess','panel-invite','decision','release-outcomes']);
const panelOps = new Set(['panel-list','panel-review']);
const candidateOps = new Set(['candidate-home','application-save','application-submit','reading-complete','study-read','exam-save','exam-submit','candidate-book']);
export function isJourneyAction(action: string) {
  return ['journey-info','code-request','code-check'].includes(action) || adminOps.has(action) || panelOps.has(action) || candidateOps.has(action);
}
const enc = new TextEncoder();
const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
const bytes = (s: string) => Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
const key = () => crypto.subtle.importKey('raw',enc.encode(Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
const sign = async (purpose: string, s: string) => base64(new Uint8Array(await crypto.subtle.sign('HMAC',await key(),enc.encode('scholarship/'+purpose+'/'+s))));
async function candidateEmail(session: string, year: number) {
  try {
    const [body,sig] = session.split('.');
    if (!await crypto.subtle.verify('HMAC',await key(),bytes(sig),enc.encode('scholarship/session/'+body))) return null;
    const data=JSON.parse(new TextDecoder().decode(bytes(body)));
    return data.year===year && data.expires>Date.now() ? String(data.email) : null;
  } catch { return null; }
}
export async function handleJourney(req: Request, admin: SupabaseClient, action: string, p: Record<string,any>, headers: Record<string,string>) {
  const reply = (body: unknown,status=200) => new Response(JSON.stringify(body),{status,headers});
  let email: string|null=null;
  let actor: string|null=null;
  const rpc=async (name: string,payload: Record<string,any>)=>{
    const {data,error}=await admin.rpc('scholarship_journey',{action:name,p:payload,verified_email:email,actor});
    if(error) throw Error(error.code==='P0001'?error.message:'Unable to complete this scholarship request. Check the year, dates and required fields.');
    return data;
  };
  try {
    if(adminOps.has(action)){
      const auth=await authenticateAal2AdminOrWorker({req,supabaseUrl:Deno.env.get('SUPABASE_URL')!,anonKey:Deno.env.get('SUPABASE_ANON_KEY')!,adminClient:admin,mfaPurpose:'scholarship administration'});
      if(!auth.ok)return reply({error:auth.error},auth.status);
      actor=auth.userId;
    } else if(panelOps.has(action)){
      const {data,error}=await admin.auth.getUser((req.headers.get('Authorization')||'').replace(/^Bearer\s+/i,''));
      if(error||!data.user)return reply({error:'Sign in to your committee portal account first.'},401);
      actor=data.user.id;
      const profile=await admin.from('users').select('is_active').eq('id',actor).maybeSingle();
      if(!profile.data?.is_active)return reply({error:'An active committee account is required.'},403);
    } else if(candidateOps.has(action)){
      email=await candidateEmail(String(p.session||''),Number(p.year));
      if(!email)return reply({error:'Your session has expired. Request a new sign-in code.'},401);
    }
    if(action==='email-resend'){
      const {data,error}=await admin.rpc('scholarship_email_resend',{action:'request',p,actor});
      if(error)throw Error(error.code==='P0001'?error.message:'Unable to request this resend. Refresh the email activity and try again.');
      return reply(data);
    }
    if(['email-activity','email-events','email-sync'].includes(action))return reply(await scholarshipEmailActivity(admin,action,p));
    if(action==='code-request'){
      const email=String(p.email||'').trim().toLowerCase();
      const id=crypto.randomUUID();
      const code=String(randomInt(1_000_000)).padStart(6,'0');
      const ip=req.headers.get('cf-connecting-ip')||req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()||'unknown';
      const result=await rpc('code-issue',{year:p.year,email,id,ip_hash:await sign('ip',ip),digest:await sign('code',id+'/'+code)});
      if(result.send){
        const {error:trackingError}=await admin.from('scholarship_email_messages').insert({id,year:Number(p.year),email,name:'',kind:'Sign-in code',subject:'Your Bendigo Flying Club scholarship sign-in code',status:'processing',tracking_tag:true});
        if(trackingError)throw trackingError;
        try{ 
        const res=await fetch('https://api.brevo.com/v3/smtp/email',{method:'POST',headers:{'api-key':Deno.env.get('BREVO_API_KEY')!,'Content-Type':'application/json'},body:JSON.stringify({
          sender:{email:Deno.env.get('BREVO_SENDER_EMAIL')||'no-reply@bendigoflyingclub.com.au',name:'Bendigo Flying Club'},
          tags:scholarshipTags(id),headers:{idempotencyKey:id},to:[{email}],subject:'Your Bendigo Flying Club scholarship sign-in code',
          htmlContent:await brandPortalEmailHtml(scholarshipSignInEmail(Number(p.year),String(code))),
          textContent:'Your code is '+code+'. It expires in 10 minutes. Return to your '+Number(p.year)+' scholarship progress portal: https://portal.bendigoflyingclub.com.au/scholarship?year='+Number(p.year)
        })});
        await recordScholarshipResponse(admin,id,res);
        const {error:saved}=await admin.from('scholarship_email_messages').update({status:'sent',accepted_at:new Date().toISOString()}).eq('id',id);if(saved)throw saved;
        }catch(error){await admin.from('scholarship_email_messages').update({status:'failed',last_error:'Sign-in email could not be confirmed as sent.'}).eq('id',id);throw error;}
      }
      return reply({id});
    }
    if(action==='code-check'){
      const id=String(p.id||''),code=String(p.code||'').trim();
      if(!/^\d{6}$/.test(code))return reply({error:'Enter the six-digit email code.'},400);
      const verified=await rpc('code-verify',{year:p.year,id,digest:await sign('code',id+'/'+code)});
      if(!verified)return reply({error:'This code is incorrect, expired or already used.'},400);
      const body=base64(enc.encode(JSON.stringify({year:Number(p.year),email:verified,expires:Date.now()+8*3600_000})));
      return reply({session:body+'.'+await sign('session',body)});
    }
    if(action==='material-upload'){
      const path=Number(p.year)+'/'+crypto.randomUUID()+'.pdf';
      const {data,error}=await admin.storage.from('scholarship-study').createSignedUploadUrl(path);
      if(error||!data)throw Error('Could not prepare the study PDF upload.');
      return reply({path,token:data.token});
    }
    if(action==='material-preview'){
      const {data,error}=await admin.storage.from('scholarship-study').createSignedUrl(String(p.path),120);
      if(error||!data)throw Error('Study document unavailable.');
      return reply({url:data.signedUrl});
    }
    const data=await rpc(action,p);
    if ((action === 'journey-info' || candidateOps.has(action)) && data?.published === false) {
      for (const field of ['study_at','exam_at','exam_end','booking_at','booking_closes','application_opens','panel_release']) data[field]=null;
    }
    if(action==='study-read'){
      if(!data.material)throw Error('The two-week reading window is closed.');
      const remaining=Math.floor((Date.parse(data.exam_at)-Date.now())/1000);
      if(remaining<1)throw Error('The reading window has ended.');
      const url=await admin.storage.from('scholarship-study').createSignedUrl(data.material,Math.min(remaining,120));
      if(url.error||!url.data)throw Error('The study document could not be opened.');
      return reply({url:url.data.signedUrl});
    }
    return reply(data);
  }catch(error){return reply({error:error instanceof Error?error.message:'Scholarship request failed.'},400);}
}
