import React, { useCallback, useEffect, useRef, useState } from 'react';
import { scholarshipApi, scholarshipTime } from './scholarshipApi';
import { type Candidate, applicationFields, when, button, primary, field, openMaterial } from './scholarshipJourney';
import { ScholarshipClockControls, initialClock } from './ScholarshipClockControls';
import { scholarshipNextTask } from './scholarshipNextTask';
import ScholarshipPanel from './ScholarshipPanel';
import { PhoneInput } from '../common/PhoneNumber';
import { formatPhoneNumber } from '../../utils/phoneNumbers';

export default function ScholarshipJourneyPage(){
  const query=new URLSearchParams(window.location.search);
  return query.get('panel')==='1' ? <ScholarshipPanel/> : <Journey yearParam={query.get('year')} preview={query.get('preview')==='1'} />;
}
function Journey({yearParam,preview}:{yearParam:string|null;preview:boolean}){
  const [home,setHome]=useState<Candidate>(),[session,setSession]=useState(''),[email,setEmail]=useState(''),[code,setCode]=useState(''),[challenge,setChallenge]=useState('');
  const [form,setForm]=useState<Record<string,string>>({}),[answers,setAnswers]=useState<(number|null)[]>([]),[slot,setSlot]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [saving,setSaving]=useState(false),[saveError,setSaveError]=useState('');
  const examVersion=useRef(0);
  const [requestId]=useState(()=>crypto.randomUUID());
  const year=home?.year;
  const [clock,setClock]=useState(initialClock);
  const [expanded,setExpanded]=useState<number|null>(null);
  const sequence=useRef(0),mutating=useRef(false),dirtyForm=useRef(false),dirtyExam=useRef(false);
  const updateApplicationField = (key: string, value: string) => {
    dirtyForm.current = true;
    setForm(current => ({ ...current, [key]: value }));
  };
  const apply=useCallback((d:Candidate,background=false)=>{
    setHome(d);
    if(!background || !dirtyForm.current || d.submitted_at){setForm({...d.form,phone:formatPhoneNumber(d.form?.phone)});dirtyForm.current=false;}
    if(!background || !dirtyExam.current || !d.questions){setAnswers(d.questions?.map((_,i)=>d.answers?.[i]??null)||[]);dirtyExam.current=false;}
  },[]);
  const load=useCallback(async(background=false)=>{
    if(background && mutating.current)return;
    const request=++sequence.current;
    if(preview){
      const d=await scholarshipApi<Candidate>('clock-preview',{year:yearParam,preview_at:clock.at||null,scenario:clock.scenario,simulate_open:clock.simulateOpen,use_example:clock.useExample});
      if(request===sequence.current){apply(d);setError('');}
      return;
    }
    const selectedYear=yearParam||new URLSearchParams(window.location.search).get('year');
    const info=await scholarshipApi<Candidate>('journey-info',{year:selectedYear});
    if(request!==sequence.current)return;
    const token=sessionStorage.getItem('bfc-scholarship-'+info.year)||'';
    if(token){
      try{
        const d=await scholarshipApi<Candidate>('candidate-home',{year:info.year,session:token});
        if(request!==sequence.current)return;
        // A returning candidate stays with their own round when the public link changes year.
        if(!yearParam)window.history.replaceState(window.history.state,'','/scholarship?year='+info.year);
        setSession(token);apply(d,background);setError('');return;
      }catch(e){if(request!==sequence.current)return;if(!String(e).includes('expired'))throw e;sessionStorage.removeItem('bfc-scholarship-'+info.year);setNotice('Sign in again with your application email to continue.');}
    }
    setSession('');apply(info);setError('');
  },[yearParam,preview,clock,apply]);
  useEffect(()=>{void load().catch(e=>setError(e.message));return()=>{sequence.current++;};},[load]);
  useEffect(()=>{
    if(preview||!home)return;
    const refresh=()=>{if(!document.hidden)void load(true).catch(e=>setError(e.message));};
    const next=[home.study_at,home.exam_at,home.exam_end,home.booking_at,home.booking_closes,home.panel_release,home.panel_at].filter(Boolean).map(d=>Date.parse(d!)-Date.parse(home.server_now)).filter(t=>t>0).sort((a,b)=>a-b)[0];
    const timer=next===undefined?undefined:window.setTimeout(refresh,Math.min(next+300,2147483647));
    // Also pick up manual releases, network recovery and tabs waking from sleep.
    const poll=window.setInterval(refresh,60000);
    window.addEventListener('focus',refresh);window.addEventListener('online',refresh);document.addEventListener('visibilitychange',refresh);
    return()=>{window.clearTimeout(timer);window.clearInterval(poll);window.removeEventListener('focus',refresh);window.removeEventListener('online',refresh);document.removeEventListener('visibilitychange',refresh);};
  },[home,preview,load]);
  const run=async(fn:()=>Promise<void>)=>{if(mutating.current||preview)return;mutating.current=true;sequence.current++;setBusy(true);setError('');setNotice('');try{await fn();}catch(e){setError(e instanceof Error?e.message:'Please try again.');}finally{mutating.current=false;setBusy(false);}};
  const save=async(action:string,values:object,message:string)=>{apply(await scholarshipApi<Candidate>(action,{year,session,...values}));setNotice(message);};
  const saveExam=useCallback(async()=>{
    if(preview||!session||!home?.questions||!dirtyExam.current||mutating.current)return;
    const version=examVersion.current;
    mutating.current=true;sequence.current++;setSaving(true);setSaveError('');
    try{
      const d=await scholarshipApi<Candidate>('exam-save',{year,session,answers,expected_saved_at:home.exam_saved_at??null});
      // Keep changes made while this save was in flight; the next save includes them.
      apply(d,true);
      if(examVersion.current===version)dirtyExam.current=false;
    }catch(e){setSaveError(e instanceof Error?e.message:'Unable to save your answers.');}
    finally{mutating.current=false;setSaving(false);}
  },[preview,session,home?.questions,home?.exam_saved_at,year,answers,apply]);
  useEffect(()=>{
    if(!dirtyExam.current||busy||saving||saveError.includes('another tab'))return;
    const timer=window.setTimeout(()=>void saveExam(),saveError?30000:1000);
    return()=>window.clearTimeout(timer);
  },[answers,busy,saving,saveError,saveExam]);
  useEffect(()=>{
    const preventLoss=(e:BeforeUnloadEvent)=>{if(dirtyExam.current){e.preventDefault();e.returnValue='';}};
    const retry=()=>{if(dirtyExam.current&&!saveError.includes('another tab'))void saveExam();};
    window.addEventListener('beforeunload',preventLoss);window.addEventListener('online',retry);
    return()=>{window.removeEventListener('beforeunload',preventLoss);window.removeEventListener('online',retry);};
  },[saveExam,saveError]);
  const task=home?scholarshipNextTask(home):undefined;
  const personal=Boolean(session||preview);
  useEffect(()=>{if(personal && task)setExpanded(task.step);},[task?.step,task?.available,personal,preview ? home?.server_now : undefined]);
  const windowStatus=(start?:string|null,end?:string|null)=>{
    if(!start||!end||!home?.published)return 'Dates to be announced';
    const now=Date.parse(home.server_now);
    return now<Date.parse(start)?'Upcoming':now<Date.parse(end)?'Open':'Window ended';
  };
  const section=(title:string,status:string,body:React.ReactNode)=>{
    const step=Number(title[0]),open=!personal||expanded===step;
    return <section id={'scholarship-step-'+step} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
      <h2>{personal?<button type="button" aria-expanded={open} aria-controls={'stage-body-'+step} onClick={()=>setExpanded(open?null:step)} className="flex w-full flex-wrap items-center justify-between gap-2 text-left">
        <span className="text-xl font-semibold">{title}</span><span className="text-sm text-slate-600">{status}{personal&&(open?' ▴':' ▾')}</span>
      </button>:<span className="flex flex-wrap items-center justify-between gap-2"><span className="text-xl font-semibold">{title}</span><span className="text-sm text-slate-600">{status}</span></span>}</h2>
      <div hidden={!open} id={'stage-body-'+step}>{body}</div></section>;
  };
  return <main className="min-h-screen bg-slate-50 text-slate-900"><header className="bg-slate-950 px-6 py-9 text-white"><div className="mx-auto max-w-3xl"><p className="text-sky-200">Bendigo Flying Club</p><h1 className="mt-2 text-3xl font-bold">{year} Scholarship</h1></div></header>
    <div className="mx-auto max-w-3xl space-y-4 p-5">
    {error&&<p role="alert" className="rounded bg-red-50 p-3 text-red-800">{error}</p>}{notice&&<p role="status" className="rounded bg-green-50 p-3">{notice}</p>}
    {preview&&home&&<ScholarshipClockControls home={home} clock={clock} change={c=>{setError('');setClock(c);}}/>}
    {preview&&error&&!home&&<a className="underline" href="/scholarship-admin">Sign in through Scholarship administration</a>}
    {!home?<button className={button} onClick={()=>void load().catch(e=>setError(e.message))}>Load scholarship</button>:<>
      {preview?<p className="rounded border bg-white p-4">Preview time · {when(home.server_now)}{home.preview_example && ' · Example schedule'}</p>:!session?<form className="space-y-3 rounded-xl border bg-white p-5" onSubmit={e=>{e.preventDefault();void run(async()=>{
        if(!challenge){const d=await scholarshipApi<{id:string}>('code-request',{year,email});setChallenge(d.id);setNotice('Enter the code sent to your email if this round is available to you.');}
        else {const d=await scholarshipApi<{session:string}>('code-check',{year,id:challenge,code});sessionStorage.setItem('bfc-scholarship-'+year,d.session);setChallenge('');setCode('');await load();}
      });}}>
        <h2 className="text-xl font-semibold">Sign in to your progress portal</h2>
        <p>{home.applications_open?'Use your email to start an application or return to your progress.':'Use your email to return to an existing application for this round.'}</p>
        <label className="block">Email<input className={field} type="email" autoComplete="email" required disabled={!!challenge} value={email} onChange={e=>setEmail(e.target.value)}/></label>
        {challenge&&<label className="block">Email code<input className={field} required autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={e=>setCode(e.target.value)}/></label>}
        <button className={primary} disabled={busy}>{challenge?'Verify code':'Email me a sign-in code'}</button> {challenge&&<button className={button} type="button" onClick={()=>{setChallenge('');setCode('');}}>Request another code</button>}
      </form>:<div className="flex flex-wrap items-center justify-between gap-2"><strong>{home.email}</strong><button className={button} disabled={busy||saving} onClick={()=>{if(dirtyExam.current&&!window.confirm('Your latest answers have not been saved. Sign out and discard these changes?'))return;setSaveError('');sessionStorage.removeItem('bfc-scholarship-'+year);setSession('');setHome(undefined);setForm({});setAnswers([]);setError('');setNotice('');void load().catch(e=>setError(e.message));}}>Sign out</button></div>}
      {personal && task && <section aria-live="polite" className="space-y-2 rounded-xl border border-blue-300 bg-blue-50 p-5">
        <p className="text-sm font-semibold text-blue-800">Your next step</p><h2 className="text-xl font-semibold">{task.title}</h2>
        {task.opens&&<p>Opens {when(task.opens)}</p>}{task.closes&&<p>Closes {when(task.closes)}</p>}{task.detail&&<p>{task.detail}</p>}
        {task.available&&<button className={primary} onClick={()=>{setExpanded(task.step);document.getElementById('scholarship-step-'+task.step)?.scrollIntoView({block:'start'});}}>Go to step {task.step}</button>}
      </section>}
      {session && home.submitted_at && <p className="text-sm">Return with the same email using <a className="underline" href={'/scholarship?year='+year}>your {year} progress link</a>.</p>}
      {section('1. Application',home.submitted_at?'Submitted':home.legacy?'Earlier application not recorded':home.applications_open?'Open':'Closed',<>
        {home.application_opens && <p>Opened {when(home.application_opens)}</p>}{home.study_at && <p>Application deadline: {when(home.study_at)}</p>}
        {home.submitted_at?<><p>Submitted {when(home.submitted_at)}</p><details><summary>Your application</summary>{applicationFields.map(([k,l])=><p key={k} className="mt-2 whitespace-pre-line"><strong>{l}</strong><br/>{form[k]}</p>)}</details></>
        :((preview||session) && home.applications_open && !home.legacy)?<form className="grid gap-3 sm:grid-cols-2" onSubmit={e=>{e.preventDefault();void run(()=>save('application-submit',form,'Application submitted.'));}}>
          {applicationFields.map(([key, label], index) => (
            <label key={key} className={index >= 4 ? 'sm:col-span-2' : ''}>
              {label}
              {index >= 4 ? (
                <textarea required className={field} maxLength={5000} value={form[key] || ''}
                  onChange={event => updateApplicationField(key, event.target.value)} />
              ) : key === 'phone' ? (
                <PhoneInput required className={field} value={form.phone || ''}
                  onValueChange={value => updateApplicationField(key, value)} />
              ) : (
                <input required className={field} type={key === 'age' ? 'number' : 'text'}
                  min={key === 'age' ? 1 : undefined} max={key === 'age' ? 120 : undefined}
                  value={form[key] || ''} onChange={event => updateApplicationField(key, event.target.value)} />
              )}
            </label>
          ))}
          <div className="flex gap-2 sm:col-span-2"><button className={button} type="button" disabled={busy||preview} onClick={()=>void run(()=>save('application-save',form,'Draft saved.'))}>Save draft</button><button disabled={busy||preview} className={primary}>Submit application</button></div>
        </form>:<p>{home.applications_open?'Applications close when the reading period begins.':'Applications are currently closed.'}</p>}
      </>)}
      {section('2. Study material',home.legacy&&!home.submitted_at?'Historical · not recorded':windowStatus(home.study_at,home.exam_at),<><p>{home.study_at && home.exam_at ? when(home.study_at)+' to '+when(home.exam_at) : 'All candidates have two weeks to read the study material.'}</p>{home.readable&&<button className={primary} disabled={busy||preview} onClick={()=>void run(()=>openMaterial('study-read',{year,session}))}>Open study PDF</button>}
        {home.study_completed_at?<p>Reading marked complete {when(home.study_completed_at)}.</p>:home.readable&&<button className={button} disabled={busy||preview} onClick={()=>void run(()=>save('reading-complete',{},'Reading complete. Your exam opens at the scheduled cohort time.'))}>I have finished reading</button>}</>)}
      {section('3. Exam',home.exam_submitted?'Submitted':home.legacy&&!home.submitted_at?'Historical · not recorded':windowStatus(home.exam_at,home.exam_end),<><p>{home.exam_at && home.exam_end ? when(home.exam_at)+' to '+when(home.exam_end) : 'The cohort has one week to sit the exam after reading closes.'}</p>
        {home.exam_submitted&&<p>Submitted {when(home.exam_submitted)}{home.exam_score!=null && ' · '+home.exam_score+'%'}</p>}
        {home.questions&&<form className="space-y-5" onSubmit={e=>{e.preventDefault();void run(()=>save('exam-submit',{answers,expected_saved_at:home.exam_saved_at??null},'Exam submitted.'));}}>
        {home.questions.map((q,i)=><fieldset key={i} disabled={busy||preview}><legend className="font-semibold">{i+1}. {q.prompt}</legend>{q.options.map((o,j)=><label className="mt-2 flex gap-2" key={j}><input type="radio" required name={'q'+i} checked={answers[i]===j} onChange={()=>{dirtyExam.current=true;examVersion.current++;setSaveError('');setAnswers(answers.map((v,k)=>k===i?j:v));}}/>{o}</label>)}</fieldset>)}
        <div className="space-y-2" aria-live="polite">
          <p className="text-sm text-slate-600">{saving?'Saving answers…':dirtyExam.current?'Unsaved changes':home.exam_saved_at?'All changes saved':'Answers save automatically as you work.'}{home.exam_saved_at&&' · Last saved '+when(home.exam_saved_at)}</p>
          {saveError&&<p role="alert" className="text-red-700">{saveError} {saveError.includes('another tab')?<button type="button" className="underline" onClick={()=>{if(window.confirm('Reload the saved answers? Your unsaved changes in this tab will be discarded.')){setSaveError('');void load().catch(e=>setSaveError(e.message));}}}>Reload saved answers</button>:<><span>We will retry automatically. Keep this page open.</span> <button type="button" className="underline" disabled={saving} onClick={()=>void saveExam()}>Retry now</button></>}</p>}
          <p className="text-sm text-slate-600">Saving answers does not submit your exam. Submit before the closing time.</p>
        </div>
        <button className={primary} disabled={busy||saving||preview||saveError.includes('another tab')}>Submit exam</button></form>}
      </>)}
      {section('4. Trial flight and interview',home.reservation?.status||(home.booking_at?'Booking opens '+when(home.booking_at):'Upcoming'),<>
        <p>45 minutes with a ground instructor followed by a one-hour flight.</p>{home.booking_at&&<p>Booking opens {when(home.booking_at)}. {home.booking_closes?'Closes '+when(home.booking_closes)+'.':'No closing date has been set.'}</p>}
        {home.reservation&&<p>{when(home.reservation.start_time)} · Flight starts {scholarshipTime(home.reservation.start_time,45)}</p>}
        {home.trial_reviewed && <p>Trial assessment completed {when(home.trial_reviewed)}.</p>}
        {session && !home.legacy && !home.reservation && !home.exam_submitted && <p>Submit your exam to access the trial slots when booking opens.</p>}
        {home.slots && (home.slots.length?<form onSubmit={e=>{e.preventDefault();void run(async()=>{await scholarshipApi('candidate-book',{year,session,slot_id:slot,request_id:requestId});await load();setNotice('Both sessions are booked. Your itinerary will be emailed to you.');});}}>
          <label>Available interviews<select required className={field} value={slot} onChange={e=>setSlot(e.target.value)}><option value="">Choose your ground start time</option>{home.slots.map(s=><option key={s.id} value={s.id}>{when(s.start_time)}</option>)}</select></label><button disabled={busy||preview} className={primary}>Book both sessions</button></form>:<p>There are currently no available slots.</p>)}
      </>)}
      {section('5. Committee panel interview',home.panel_at?'Shortlisted':home.decision==='unsuccessful'?'Not shortlisted':'By invitation',<p>{home.panel_at?when(home.panel_at)+' · '+home.panel_location:home.decision==='unsuccessful'?'You were not selected for a panel interview this round.':(home.panel_release?'Shortlist release: '+when(home.panel_release):'The club will publish shortlisted candidates’ panel details here.')}</p>)}
      {section('6. Outcome',home.decision||'Pending',<p>{!home.decision&&'Results open when the club releases the cohort decisions. '}{home.decision==='awarded'?'You have been awarded the scholarship.':home.decision==='unsuccessful'?'Your application was unsuccessful this round.':'The club will publish your outcome here.'}</p>)}
      <footer className="flex flex-wrap gap-4 text-sm"><a className="underline" href={'mailto:'+home.contact}>Contact the club</a><a className="underline" href="/privacy">Privacy notice</a><a className="underline" href="/scholarship?panel=1">Committee panel</a></footer>
    </>}
    </div></main>;
}
