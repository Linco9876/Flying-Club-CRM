import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { normaliseScholarshipEvent,matchHistoricalScholarshipMessage } from '../_shared/scholarshipEmailActivity.ts';

export const scholarshipTags=(id:string)=>['bfc-scholarship','bfc-scholarship-'+id];
export async function recordScholarshipResponse(admin:SupabaseClient,id:string,response:Response){
 const result=await response.json().catch(()=>null);
 if(!response.ok&&result?.code!=='duplicate_parameter')throw Error(`Email provider returned ${response.status}`);
 const values:Record<string,unknown>={tracking_tag:true};
 if(result?.messageId)values.provider_id=result.messageId;
 const {error}=await admin.from('scholarship_email_messages').update(values).eq('id',id);
 if(error)throw error;
}
async function brevo(path:string,params:Record<string,string>){
 const response=await fetch('https://api.brevo.com/v3/'+path+'?'+new URLSearchParams(params),{headers:{'api-key':Deno.env.get('BREVO_API_KEY')||''},signal:AbortSignal.timeout(12000)});
 if(!response.ok)throw Error(`Brevo activity sync returned ${response.status}.`);
 return response.json();
}
async function saveEvents(admin:SupabaseClient,rows:Record<string,unknown>[]){
 const events=rows.map(normaliseScholarshipEvent).filter(x=>x!==null);
 if(!events.length)return;
 const ids=[...new Set(events.map(e=>e.provider_id))];
 const messages=[];
 for(let i=0;i<ids.length;i+=100){
   const {data,error}=await admin.from('scholarship_email_messages').select('id,provider_id,email').in('provider_id',ids.slice(i,i+100));
   if(error)throw error;messages.push(...data||[]);
 }
 const mapping=new Map(messages.map(m=>[m.provider_id,m]));
 const records=[];
 for(const e of events){
   let m=mapping.get(e.provider_id);
   // Recover the provider ID if its original HTTP response was lost.
   if(!m){
     const original=rows.find(r=>r.messageId===e.provider_id);
     const tag=String(original?.tag||'').match(/bfc-scholarship-([0-9a-f]{8}-[0-9a-f-]{27})/i)?.[1];
     if(tag){const {data,error}=await admin.from('scholarship_email_messages').select('id,provider_id,email').eq('id',tag).maybeSingle();if(error)throw error;
       if(data&&data.email.toLowerCase()===e.email&&!data.provider_id){const {error:updateError}=await admin.from('scholarship_email_messages').update({provider_id:e.provider_id}).eq('id',data.id).is('provider_id',null);if(updateError)throw updateError;m={...data,provider_id:e.provider_id};mapping.set(e.provider_id,m);}}
   }
   if(!m||m.email.toLowerCase()!==e.email)continue;
   const {provider_id:_,email:__,...value}=e;
   const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([m.id,value])));
   records.push({event_key:Array.from(new Uint8Array(digest)).map(b=>b.toString(16).padStart(2,'0')).join(''),message_id:m.id,...value});
 }
 // A repeated provider page must not duplicate its events.
 const unique=[...new Map(records.map(r=>[r.event_key,r])).values()];
 for(let i=0;i<unique.length;i+=200){const {error}=await admin.from('scholarship_email_events').upsert(unique.slice(i,i+200),{onConflict:'event_key',ignoreDuplicates:true});if(error)throw error;}
}
async function collect(admin:SupabaseClient,params:Record<string,string>){
 for(let offset=0;offset<10000;offset+=1000){
   const data=await brevo('smtp/statistics/events',{...params,limit:'1000',offset:String(offset),sort:'asc'});
   const rows=data.events||[];await saveEvents(admin,rows);
   if(rows.length<1000)return;
 }
 throw Error('Email activity is still catching up. Contact the portal administrator.');
}
export async function syncScholarshipEmailActivity(admin:SupabaseClient){
 const now=new Date(),iso=now.toISOString();
 const {data:state,error}=await admin.from('scholarship_email_sync').update({lease_until:new Date(+now+180000).toISOString()}).eq('id',1).lt('lease_until',iso).select().maybeSingle();
 if(error)throw error;if(!state)return;
 try{
   const since=new Date(Math.max(+now-88*86400000,Date.parse(state.last_synced_at||iso)-86400000)).toISOString().slice(0,10);
   await collect(admin,{tags:JSON.stringify(['bfc-scholarship']),startDate:since,endDate:iso.slice(0,10)});
   // Recover historical provider IDs using exact recipient, subject and send time.
   const {data:legacy,error:legacyError}=await admin.from('scholarship_email_messages').select('*').eq('tracking_tag',false).not('accepted_at','is',null).gte('accepted_at',new Date(+now-89*86400000).toISOString()).order('history_checked_at',{nullsFirst:true}).limit(5);
   if(legacyError)throw legacyError;
   for(const m of legacy||[]){
     let id=m.provider_id;
     if(!id){
       const startDate=new Date(Date.parse(m.accepted_at)-120000).toISOString().slice(0,10),endDate=new Date(Date.parse(m.accepted_at)+120000).toISOString().slice(0,10);
       const result=await brevo('smtp/emails',{email:m.email,startDate,endDate,limit:'1000'});
       id=matchHistoricalScholarshipMessage(m,result.transactionalEmails||[]);
       if(id){const {error}=await admin.from('scholarship_email_messages').update({provider_id:id}).eq('id',m.id);if(error)throw error;}
     }
     if(id)await collect(admin,{messageId:id,days:'90'});
     const {error}=await admin.from('scholarship_email_messages').update({history_checked_at:iso}).eq('id',m.id);if(error)throw error;
   }
   const {error}=await admin.from('scholarship_email_sync').update({last_synced_at:iso,last_error:null,lease_until:new Date(Date.now()+60000).toISOString()}).eq('id',1);if(error)throw error;
 }catch(error){
   const message=error instanceof Error?error.message:'Email activity sync failed.';
   await admin.from('scholarship_email_sync').update({last_error:message,lease_until:new Date(Date.now()+60000).toISOString()}).eq('id',1);
   throw error;
 }
}
export async function scholarshipEmailActivity(admin:SupabaseClient,action:string,p:Record<string,any>){
 const year=Number(p.year);if(!Number.isInteger(year)||year<2000||year>2200)throw Error('Choose a scholarship year.');
 if(action==='email-events'){
   const {data:m,error}=await admin.from('scholarship_email_messages').select('id').eq('id',p.id).eq('year',year).maybeSingle();if(error)throw error;if(!m)throw Error('Email not found in this year.');
   const page=Math.max(0,Math.min(10000,Number(p.page)||0));
   const {data,count,error:eventsError}=await admin.from('scholarship_email_events').select('event_key,event,occurred_at,link,reason',{count:'exact'}).eq('message_id',m.id).order('occurred_at').order('event_key').range(page*100,page*100+99);
   if(eventsError)throw eventsError;return {events:data,total:count};
 }
 if(action==='email-sync')await syncScholarshipEmailActivity(admin);
 const page=Math.max(0,Math.min(10000,Number(p.page)||0));
 let query=admin.from('scholarship_email_activity').select('*',{count:'exact'}).eq('year',year);
 const search=String(p.search||'').replace(/[^\p{L}\p{N}@. -]/gu,'').slice(0,120);
 if(search)query=query.or(`email.ilike.%${search}%,name.ilike.%${search}%`);
 if(['delivered','opened','clicked'].includes(p.filter))query=query.not(p.filter+'_at','is',null);
 if(p.filter==='issues')query=query.or('failure_at.not.is.null,status.eq.failed');
 if(p.filter==='unconfirmed')query=query.is('delivered_at',null);
 const {data,count,error}=await query.order('created_at',{ascending:false}).order('id').range(page*100,page*100+99);
 if(error)throw error;
 const {data:state,error:stateError}=await admin.from('scholarship_email_sync').select('last_synced_at,last_error').eq('id',1).single();if(stateError)throw stateError;
 const {data:options,error:optionsError}=await admin.rpc('scholarship_email_resend',{action:'options',p:{year,ids:(data||[]).map(m=>m.id)}});if(optionsError)throw optionsError;
 const byId=new Map((options||[]).map((o:any)=>[o.id,o]));
 return {messages:(data||[]).map(m=>({...m,...(byId.get(m.id) as object||{})})),total:count,sync:state};
}
