import React,{useCallback,useEffect,useState} from 'react';
import {scholarshipApi} from './scholarshipApi';
import {applicationFields,button,field,primary,when} from './scholarshipJourney';
type Interview={id:string;year:number;form:Record<string,string>;exam_score:number|null;trial_score:number|null;trial_notes:string|null;panel_at:string;location:string;score:number|null;notes:string|null;archived:boolean};
export default function ScholarshipPanel(){
 const [list,setList]=useState<Interview[]>([]),[error,setError]=useState(''),[loading,setLoading]=useState(true);
 const load=useCallback(async()=>{try{setList(await scholarshipApi<Interview[]>('panel-list'));setError('');}catch(e){setError(e instanceof Error?e.message:'Could not load interviews.');}finally{setLoading(false);}},[]);
 useEffect(()=>{void load();},[load]);
 return <main className="mx-auto max-w-3xl space-y-4 p-6"><h1 className="text-2xl font-bold">Scholarship panel interviews</h1>
 {error?<div role="alert">{error} <a className="underline" href="/">Open portal sign-in</a> <button className={button} onClick={()=>void load()}>Retry</button></div>:loading?<p>Loading interviews…</p>:!list.length?<p>No interviews are assigned to your account.</p>:list.map(r=><Review key={r.id} row={r} refresh={load}/>)}</main>;
}
function Review({row,refresh}:{row:Interview;refresh:()=>Promise<void>}){
 const [score,setScore]=useState(String(row.score??'')),[notes,setNotes]=useState(row.notes||''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 return <article className="space-y-3 rounded-lg border p-4"><h2 className="font-semibold">{row.form.name} · {row.year}</h2><p>{when(row.panel_at)} · {row.location}</p>
 <details><summary>Application and previous assessments</summary>{applicationFields.slice(4).map(([k,l])=><p className="mt-2" key={k}><strong>{l}</strong><br/>{row.form[k]}</p>)}<p>Exam {row.exam_score??'Unrecorded'} · Trial {row.trial_score??'Unrecorded'}</p><p>{row.trial_notes}</p></details>
 <form className="space-y-2" onSubmit={async e=>{e.preventDefault();setBusy(true);try{await scholarshipApi('panel-review',{year:row.year,id:row.id,score:Number(score),notes});await refresh();setMessage('Panel assessment saved.');}catch(e){setMessage(e instanceof Error?e.message:'Save failed.');}finally{setBusy(false);}}}>
 <fieldset disabled={busy||row.archived||Date.parse(row.panel_at)>Date.now()} className="space-y-2"><label className="block">Panel score (0–100)<input className={field} required type="number" min="0" max="100" value={score} onChange={e=>setScore(e.target.value)}/></label><label className="block">Assessment notes<textarea required className={field} value={notes} onChange={e=>setNotes(e.target.value)}/></label><button className={primary}>Save my assessment</button></fieldset></form>{message&&<p role="status">{message}</p>}</article>;
}
