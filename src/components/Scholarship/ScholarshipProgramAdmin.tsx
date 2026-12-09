import { PhoneLink } from '../common/PhoneNumber';
import React,{useCallback,useEffect,useState} from 'react';
import { supabase } from '../../lib/supabase';
import { normaliseSafetyOccurrenceTimestamp } from '../../utils/safetyReportDateTime';
import { scholarshipApi,scholarshipLocalInput } from './scholarshipApi';
import { type Program,type Application,type Question,applicationFields,button,field,primary,when,openMaterial } from './scholarshipJourney';

const stamp=(local:string)=>local?normaliseSafetyOccurrenceTimestamp(local,'Australia/Sydney')||null:null;
const local=(iso:string|null)=>iso?scholarshipLocalInput(iso):'';
export default function ScholarshipProgramAdmin({year,archived}:{year:number;archived:boolean}){
 const [config,setConfig]=useState<Program>(),[apps,setApps]=useState<Application[]>([]),[selected,setSelected]=useState('');
 const [view,setView]=useState<'setup'|'applications'>('applications'),[error,setError]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 const load=useCallback(async()=>{const d=await scholarshipApi<{config:Program;apps:Application[]}>('program-admin',{year});setConfig(d.config);setApps(d.apps);},[year]);
 useEffect(()=>{void load().catch(e=>setError(e.message));},[load]);
 const run=async(fn:()=>Promise<void>,msg:string)=>{setError('');setMessage('');setBusy(true);try{await fn();setMessage(msg);}catch(e){setError(e instanceof Error?e.message:'Could not save scholarship changes.');}finally{setBusy(false);}};
 const [file,setFile]=useState<File|null>(null);
 const saveConfig=async(publish:boolean)=>{if(!config)return;await run(async()=>{
   let path=config.material_path,name=config.material_name;
   if(publish){
     if(!file && !path) throw Error('Upload the study PDF first.');
     const missing=config.questions.flatMap((q,i)=>q.correct==null?[i+1]:[]);
     if(!config.questions.length || missing.length) throw Error(missing.length?'Mark the correct answer for questions '+missing.join(', ')+'.':'Add the exam questions first.');
     if(!config.study_at || Date.parse(config.study_at)<=Date.now())throw Error('Choose a future start for the shared reading period.');
     if(!config.booking_at || Date.parse(config.booking_at)<Date.parse(config.study_at)+21*86400000)throw Error('Trial booking must open after the shared exam window ends.');
     if(!config.panel_release || Date.parse(config.panel_release)<Date.parse(config.booking_at))throw Error('Choose a shortlist release date after trial booking opens.');
   }
   if(file){
     if(file.size>30*1024*1024||!file.name.toLowerCase().endsWith('.pdf'))throw Error('Select a PDF under 30 MB.');
     const upload=await scholarshipApi<{path:string;token:string}>('material-upload',{year});
     const result=await supabase.storage.from('scholarship-study').uploadToSignedUrl(upload.path,upload.token,file,{contentType:'application/pdf'});
     if(result.error)throw result.error;path=upload.path;name=file.name;
   }
   await scholarshipApi('program-save',{...config,published:publish,material_path:path,material_name:name});await load();setFile(null);
 },publish?'Cohort published.':'Program draft saved.');};
 const mutate=async(action:string,p:object)=>{await run(async()=>{await scholarshipApi(action,{...p,year});await load();},'Candidate updated.');};
 const app=apps.find(x=>x.id===selected);
 if(!config)return <p role="status">{error||'Loading program…'}</p>;
 const locked=archived||(config.published&&!!config.study_at&&Date.parse(config.study_at)<=Date.now());
 const changeQ=(i:number,update:Partial<Question>)=>setConfig({...config,questions:config.questions.map((q,k)=>i===k?{...q,...update}:q)});
 return <section className="space-y-4 rounded-xl border p-5"><div className="flex flex-wrap items-center gap-3"><button className={button} onClick={()=>setView('applications')} aria-pressed={view==='applications'}>Candidate progress ({apps.length})</button><button className={button} onClick={()=>setView('setup')} aria-pressed={view==='setup'}>Study, exam and dates</button><a href="/scholarship?panel=1" target="_blank" rel="noreferrer" className="underline">Committee panel</a></div>
 {error&&<p role="alert" className="text-red-700">{error}</p>}{message&&<p role="status">{message}</p>}
 {view==='setup'?<><h2 className="text-xl font-semibold">{year} cohort · {config.published?'Published':'Draft'}</h2>
 <fieldset disabled={busy||locked} className="space-y-4">
 <label className="block">Reading opens for all candidates (Bendigo time)<input type="datetime-local" className={field} value={local(config.study_at)} onChange={e=>{try{const study_at=stamp(e.target.value);setConfig({...config,study_at,booking_at:study_at?new Date(Date.parse(study_at)+21*86400000).toISOString():null});}catch(err){setError(String(err));}}}/></label>
 {config.study_at&&<p>Reading closes and the exam opens {when(new Date(Date.parse(config.study_at)+14*86400000).toISOString())}. The exam closes {when(new Date(Date.parse(config.study_at)+21*86400000).toISOString())}.</p>}
 {(['booking_at','panel_release'] as const).map((key,i)=><label className="block" key={key}>{i?'Panel shortlist release':'Trial booking opens'}<input type="datetime-local" className={field} value={local(config[key])} onChange={e=>{try{setConfig({...config,[key]:stamp(e.target.value)});}catch(err){setError(String(err));}}}/></label>)}
 <label className="block">Study PDF<input type="file" accept="application/pdf,.pdf" className={field} onChange={e=>setFile(e.target.files?.[0]||null)}/></label>
 </fieldset>
 {config.material_path&&<button className={button} onClick={()=>void run(()=>openMaterial('material-preview',{year,path:config.material_path}), '')}>Review {config.material_name||'study PDF'}</button>}
 <fieldset disabled={locked||busy} className="space-y-3"><details><summary className="cursor-pointer font-semibold">Review exam questions ({config.questions.length})</summary>
 {config.questions.map((q,i)=><div key={i} className="my-3 space-y-2 rounded border p-3"><label className="block">Question {i+1}<textarea className={field} value={q.prompt} onChange={e=>changeQ(i,{prompt:e.target.value})}/></label>
 {q.studyPages && <p className="text-sm">Study PDF · {q.studyPages.includes('–')?'pages':'page'} {q.studyPages}</p>}
 {q.reviewFlag && <aside className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950"><strong>Review wording</strong><p>{q.reviewFlag}</p><button type="button" className="mt-2 underline" onClick={()=>changeQ(i,{reviewFlag:undefined})}>Clear flag</button></aside>}
 {q.options.map((option,j)=><label className="flex items-center gap-2" key={j}><input type="radio" name={'key'+i} aria-label={'Correct answer '+(j+1)+' for question '+(i+1)} checked={q.correct===j} onChange={()=>changeQ(i,{correct:j})}/><input aria-label={'Answer option '+(j+1)} className={field} value={option} onChange={e=>changeQ(i,{options:q.options.map((v,k)=>k===j?e.target.value:v)})}/></label>)}
 <button type="button" className={button} onClick={()=>setConfig({...config,questions:config.questions.filter((_,k)=>k!==i)})}>Remove question</button></div>)}
 <button className={button} onClick={()=>setConfig({...config,questions:[...config.questions,{prompt:'',options:['','','',''],correct:null}]})}>Add question</button></details>
 <p>Select the correct answer for every question before publishing. Each question carries equal weight.</p><div className="flex gap-3"><button className={button} onClick={()=>void saveConfig(false)}>Save as draft</button><button className={primary} onClick={()=>void saveConfig(true)}>Publish cohort</button></div></fieldset></>
 :<><h2 className="text-xl font-semibold">Candidate progress</h2>{apps.length===0?<p>No submitted applications.</p>:<div className="overflow-auto"><table className="w-full text-left text-sm"><thead><tr>{['Candidate','Application','Exam','Trial','Panel','Outcome'].map(h=><th className="p-2" key={h}>{h}</th>)}</tr></thead><tbody>{apps.map(a=><tr key={a.id} className="border-t"><td className="p-2"><button className="underline" onClick={()=>setSelected(a.id)}>{a.form.name}</button></td><td>{a.legacy?'Historical':a.submitted_at?'Submitted':'Draft'}</td><td>{a.exam_score!=null?a.exam_score+'%':'—'}</td><td>{a.trial_score??'—'}</td><td>{a.panel_at?when(a.panel_at):'—'}</td><td>{a.decision||'Pending'}</td></tr>)}</tbody></table></div>}
 {apps.length>0 && <button disabled={busy||archived||!!config.outcomes_released} className={button} onClick={()=>{if(window.confirm("Release all recorded outcomes to every candidate in this round?"))void mutate("release-outcomes",{});}}>{config.outcomes_released?"Outcomes released":"Release all outcomes together"}</button>}
 {app&&<Assessment key={app.id} app={app} disabled={busy||archived||!!config.outcomes_released} mutate={mutate}/>}</>}
 </section>;
}
function Assessment({app,disabled,mutate}:{app:Application;disabled:boolean;mutate:(action:string,p:object)=>Promise<void>}){
 const [score,setScore]=useState(String(app.trial_score??'')),[notes,setNotes]=useState(app.trial_notes||''),[members,setMembers]=useState(app.panel_members.map(m=>m.email).join(', '));
 const [time,setTime]=useState(local(app.panel_at)),[location,setLocation]=useState(app.panel_location||'');
 return <div className="space-y-4 rounded border p-4"><h3 className="text-lg font-semibold">{app.form.name}</h3><p>{app.email} · <PhoneLink value={app.form.phone} /></p>
 <details><summary>Application details</summary>{applicationFields.slice(2).map(([k,l])=><p className="mt-2" key={k}><strong>{l}</strong><br/>{app.form[k]||'Not recorded'}</p>)}</details>
 <fieldset disabled={disabled} className="space-y-4"><form className="space-y-2" onSubmit={e=>{e.preventDefault();void mutate('trial-assess',{id:app.id,score:Number(score),notes});}}>
 <label className="block">Trial flight and interview score (0–100)<input className={field} required type="number" min="0" max="100" value={score} onChange={e=>setScore(e.target.value)}/></label><label className="block">Interview assessment<textarea required className={field} value={notes} onChange={e=>setNotes(e.target.value)}/></label><button className={button}>Record completed trial assessment</button></form>
 <form className="space-y-2" onSubmit={e=>{e.preventDefault();void mutate('panel-invite',{id:app.id,panel_at:stamp(time),location,members:members.split(/[,;\n]+/).map(v=>v.trim()).filter(Boolean)});}}>
 <label className="block">Panel time (Bendigo)<input required type="datetime-local" className={field} value={time} onChange={e=>setTime(e.target.value)}/></label><label className="block">Location or meeting link<input required className={field} value={location} onChange={e=>setLocation(e.target.value)}/></label>
 <label className="block">Committee members’ portal emails (comma separated)<input required className={field} value={members} onChange={e=>setMembers(e.target.value)}/></label><button className={button}>Shortlist and schedule panel</button></form>
 {app.panel_members.map(m=><p key={m.email}>{m.name} · {m.score??'Awaiting assessment'} {m.notes}</p>)}
 <div className="flex gap-2">{(['awarded','unsuccessful'] as const).map(d=><button key={d} className={button} onClick={()=>{if(window.confirm('Record '+d+' as the outcome for '+app.form.name+'?'))void mutate('decision',{id:app.id,decision:d});}}>Mark {d}</button>)}</div></fieldset></div>;
}
