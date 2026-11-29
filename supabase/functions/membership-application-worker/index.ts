import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import {createClient} from 'npm:@supabase/supabase-js@2';
import {authenticateAal2AdminOrWorker} from '../_shared/edgeSecurity.ts';
const equal=(a:string,b:string)=>{if(!a||a.length!==b.length)return false;let n=0;for(let i=0;i<a.length;i++)n|=a.charCodeAt(i)^b.charCodeAt(i);return n===0;};
Deno.serve(async req=>{
 const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
 if(req.method!=='POST')return json({error:'POST required'},405);
 const url=Deno.env.get('SUPABASE_URL')!;
 const db=createClient(url,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
 const worker=equal(Deno.env.get('PUSH_WORKER_SECRET')||'',req.headers.get('X-Push-Worker-Secret')||'');
 if(!worker){const auth=await authenticateAal2AdminOrWorker({req,supabaseUrl:url,anonKey:Deno.env.get('SUPABASE_ANON_KEY')!,adminClient:db});if(!auth.ok)return json({error:auth.error},auth.status);}
 const {data,error}=await db.from('membership_settings').select('application_invoicing_enabled').eq('id',true).single();
 if(error)return json({error:'Could not read application billing setting'},500);
 if(!data.application_invoicing_enabled)return json({disabled:true});
 const secret=Deno.env.get('INTEGRATION_WORKER_SECRET');if(!secret)return json({error:'Worker is not configured'},503);
 const response=await fetch(`${url}/functions/v1/xero-sync`,{method:'POST',headers:{'content-type':'application/json','X-Integration-Worker-Secret':secret},body:JSON.stringify({action:'process-membership-applications'})});
 return json(await response.json(),response.status);
});
