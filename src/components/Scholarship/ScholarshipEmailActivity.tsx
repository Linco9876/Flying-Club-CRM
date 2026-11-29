import React,{useCallback,useEffect,useRef,useState} from 'react';
import { RefreshCw,ChevronLeft,ChevronRight } from 'lucide-react';
import { scholarshipApi } from './scholarshipApi';

type Message={id:string;name:string;email:string;kind:string;subject:string;created_at:string;accepted_at:string|null;status:string;last_error:string|null;provider_id:string|null;
 delivered_at:string|null;opened_at:string|null;last_opened_at:string|null;clicked_at:string|null;last_clicked_at:string|null;opens:number;clicks:number;failure_at:string|null;resend_reason:string|null;resend_of?:string|null;resent_by?:string|null;};
type EmailEvent={event_key:string;event:string;occurred_at:string;link:string|null;reason:string|null};
type Activity={messages:Message[];total:number;sync:{last_synced_at:string|null;last_error:string|null}};
const stamp=(s:string|null)=>s?new Intl.DateTimeFormat('en-AU',{timeZone:'Australia/Sydney',day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit',second:'2-digit'}).format(new Date(s)):'Not recorded';
const labels:Record<string,string>={resend_requested:'Admin requested resend',resend_sent:'Resend accepted for sending',resend_attempt_failed:'Resend attempt failed',resend_cancelled:'Resend cancelled',sent:'Accepted for sending',delivered:'Delivered to recipient’s mail server',opened:'Open reported',uniqueOpened:'First open reported',click:'Link click reported',hardBounce:'Permanent delivery failure',softBounce:'Temporary delivery failure',bounce:'Delivery failure',blocked:'Blocked',invalid:'Invalid address',error:'Delivery error',spam:'Spam complaint',deferred:'Delivery delayed',unsubscribed:'Unsubscribed',loadedByProxy:'Privacy proxy loaded email'};
const button='inline-flex items-center gap-2 rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium disabled:opacity-50 dark:border-gray-600';
export default function ScholarshipEmailActivity({year}:{year:number}){
 const [data,setData]=useState<Activity>(),[search,setSearch]=useState(''),[filter,setFilter]=useState('all'),[page,setPage]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const sequence=useRef(0),resending=useRef(false);
 const [notice,setNotice]=useState(''),[revision,setRevision]=useState(0);
 const [sending,setSending]=useState(false);
 const load=useCallback(async(sync=false)=>{
   const request=++sequence.current;setBusy(true);setError('');
   try{const d=await scholarshipApi<Activity>(sync?'email-sync':'email-activity',{year,search,filter,page});if(request===sequence.current)setData(d);}
   catch(e){if(request===sequence.current)setError(e instanceof Error?e.message:'Could not load email activity.');}
   finally{if(request===sequence.current)setBusy(false);}
 },[year,search,filter,page]);
 const resend=async(m:Message)=>{
   if(resending.current)return;
   if(!window.confirm('Resend this failed email to '+(m.name?m.name+' ('+m.email+')':m.email)+'?\n\n'+m.subject+'\n\nA new message will be sent and your name and the request time will be saved in the history.'))return;
   resending.current=true;setSending(true);setError('');setNotice('');
   try{
     const result=await scholarshipApi<{id:string;already_requested:boolean}>('email-resend',{year,id:m.id,request_id:crypto.randomUUID()});
     setNotice(result.already_requested?'This email already has a resend request. Its outcome is in the email history.':'Resend queued. Its delivery status will appear as a separate message in the history.');
     setRevision(v=>v+1);await load();
   }catch(e){setError(e instanceof Error?e.message:'Could not resend the email.');}
   finally{resending.current=false;setSending(false);}
 };
 useEffect(()=>{setData(undefined);const timer=window.setTimeout(()=>void load(),250);return()=>{sequence.current++;window.clearTimeout(timer);};},[load]);
 useEffect(()=>{const refresh=()=>{if(!document.hidden)void load();};const timer=window.setInterval(refresh,60000);window.addEventListener('focus',refresh);return()=>{window.clearInterval(timer);window.removeEventListener('focus',refresh);};},[load]);
 return <section className="space-y-4 text-gray-900 dark:text-gray-100">
   <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-xl font-semibold">Email activity · {year}</h2><p className="mt-1 text-sm text-gray-600 dark:text-gray-400">Delivery, reported opens and link clicks. All dates and times are Bendigo local time.</p></div><button className={button} disabled={busy} onClick={()=>void load(true)}><RefreshCw size={16} className={busy?'animate-spin':''}/>Refresh from Brevo</button></div>
   <p className="text-sm text-gray-600 dark:text-gray-400">Updates automatically about every five minutes. Last successful sync {stamp(data?.sync.last_synced_at||null)}.</p>
   {notice&&<p role="status" className="rounded-lg bg-green-50 p-3 text-green-800 dark:bg-green-950 dark:text-green-200">{notice}</p>}
   {(error||data?.sync.last_error)&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800 dark:bg-red-950 dark:text-red-200">{error||data?.sync.last_error} Previously recorded activity is retained.</p>}
   <div className="flex flex-wrap gap-3"><label className="min-w-60 flex-1 text-sm font-medium">Candidate name or email<input type="search" className="mt-1 block w-full rounded-lg border border-gray-300 bg-white p-2.5 dark:border-gray-600 dark:bg-gray-800" value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}} placeholder="Search candidates"/></label><label className="text-sm font-medium">Show<select className="mt-1 block rounded-lg border border-gray-300 bg-white p-2.5 dark:border-gray-600 dark:bg-gray-800" value={filter} onChange={e=>{setFilter(e.target.value);setPage(0);}}>{[['all','All messages'],['delivered','Delivery confirmed'],['unconfirmed','Delivery not confirmed'],['opened','Opens reported'],['clicked','Clicks reported'],['issues','Delivery issues / complaints']].map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label></div>
   <p className="text-sm text-gray-600 dark:text-gray-400">An open or click is a signal, not proof someone read the email. Privacy features can hide opens or load emails automatically, and security scanners can click links. “Not recorded” does not mean they ignored it.</p>
   {!data?<p role="status">{busy?'Loading email activity…':'Email activity unavailable.'}</p>:<>
     <p className="text-sm">{data.total} matching messages</p>
     {!data.messages.length?<div className="rounded-xl border border-dashed p-8 text-center">No email activity for this selection yet.</div>:<div className="overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-700"><table className="w-full text-left text-sm"><thead className="bg-gray-50 dark:bg-gray-800"><tr>{['Candidate / message','Sending','Delivered','Opened','Clicked','History'].map(s=><th key={s} className="whitespace-nowrap p-3 font-semibold">{s}</th>)}</tr></thead><tbody>{data.messages.map(m=><MessageRows key={m.id} message={m} year={year} resend={resend} sending={sending} revision={revision}/>)}</tbody></table></div>}
     <div className="flex items-center justify-between"><button className={button} disabled={busy||page===0} onClick={()=>setPage(p=>p-1)}><ChevronLeft size={16}/>Previous</button><span className="text-sm">Page {page+1} of {Math.max(1,Math.ceil(data.total/100))}</span><button className={button} disabled={busy||(page+1)*100>=data.total} onClick={()=>setPage(p=>p+1)}>Next<ChevronRight size={16}/></button></div>
   </>}
 </section>;
}
function MessageRows({message:m,year,resend,sending,revision}:{message:Message;year:number;resend:(m:Message)=>Promise<void>;sending:boolean;revision:number}){
 const [open,setOpen]=useState(false);
 return <><tr className="border-t border-gray-200 align-top dark:border-gray-700"><td className="p-3"><strong className="block">{m.name||m.email}</strong>{m.name&&<span className="block text-gray-600 dark:text-gray-400">{m.email}</span>}<span className="mt-1 block">{m.subject}</span><span className="text-xs text-gray-500 dark:text-gray-400">{m.resend_of&&<>Resent by {m.resent_by}<br/></>}Created {stamp(m.created_at)}</span></td>
 <td className="p-3"><span className={m.status==='failed'?'font-medium text-red-600 dark:text-red-300':''}>{m.status==='sent'?'Accepted for sending':m.status==='processing'?'Sending':m.status==='pending'?'Queued':m.status==='cancelled'?'Cancelled':m.status==='failed'?'Send failed':m.status}</span>{m.accepted_at&&<span className="mt-1 block text-xs">{stamp(m.accepted_at)}</span>}{m.last_error&&<p className="mt-1 max-w-56 text-xs text-red-700 dark:text-red-300">{m.last_error}</p>}{!m.provider_id&&m.accepted_at&&<p className="mt-1 text-xs text-gray-500 dark:text-gray-400">Historical tracking unavailable or awaiting sync.</p>}</td>
 <td className="p-3"><span className={m.delivered_at?'text-green-700 dark:text-green-300':''}>{m.delivered_at?stamp(m.delivered_at):'Not confirmed'}</span>{m.failure_at&&<span className="mt-1 block text-xs text-red-700 dark:text-red-300">Issue reported {stamp(m.failure_at)}</span>}</td>
 <td className="p-3">{stamp(m.opened_at)}{m.last_opened_at&&m.last_opened_at!==m.opened_at&&<span className="mt-1 block text-xs">Latest {stamp(m.last_opened_at)}</span>}</td><td className="p-3">{stamp(m.clicked_at)}{m.last_clicked_at&&m.last_clicked_at!==m.clicked_at&&<span className="mt-1 block text-xs">Latest {stamp(m.last_clicked_at)}</span>}</td>
 <td className="p-3"><button className={button} aria-expanded={open} onClick={()=>setOpen(v=>!v)}>{open?'Hide':'Timeline'}</button>{(m.status==='failed'||m.failure_at)&&<div className="mt-2"><button className={button} disabled={sending||m.resend_reason!==null} title={m.resend_reason||'Resend this failed email'} onClick={()=>void resend(m)}>Resend</button>{m.resend_reason&&<p className="mt-1 max-w-60 text-xs text-gray-600 dark:text-gray-400">{m.resend_reason}</p>}</div>}</td></tr>{open&&<tr><td colSpan={6} className="border-t bg-gray-50 p-4 dark:bg-gray-800"><Timeline key={revision} id={m.id} year={year}/></td></tr>}</>;
}
function Timeline({id,year}:{id:string;year:number}){
 const [page,setPage]=useState(0),[data,setData]=useState<{events:EmailEvent[];total:number}>(),[error,setError]=useState('');
 useEffect(()=>{let active=true;setData(undefined);setError('');void scholarshipApi<{events:EmailEvent[];total:number}>('email-events',{id,year,page}).then(d=>{if(active)setData(d);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[id,year,page]);
 return <div className="space-y-2"><h3 className="font-semibold">Message timeline</h3>{error?<p role="alert">{error}</p>:!data?<p>Loading timeline…</p>:<>{!data.events.length?<p>No delivery, open or click events have been reported yet.</p>:<ol className="space-y-2">{data.events.map(e=><li key={e.event_key} className="rounded border border-gray-200 bg-white p-3 dark:border-gray-700 dark:bg-gray-900"><time className="mr-3 text-xs text-gray-600 dark:text-gray-400">{stamp(e.occurred_at)}</time><strong>{labels[e.event]||e.event}</strong>{e.link&&<p className="mt-1 break-all text-sm">Link · {e.link}</p>}{e.reason&&<p className="mt-1 text-sm">{e.reason}</p>}</li>)}</ol>}{data.total>100&&<div className="flex gap-3"><button className={button} disabled={!page} onClick={()=>setPage(p=>p-1)}>Earlier</button><button className={button} disabled={(page+1)*100>=data.total} onClick={()=>setPage(p=>p+1)}>Later</button></div>}</>}</div>;
}
