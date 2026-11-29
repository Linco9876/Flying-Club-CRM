import React,{useState} from 'react';
import { normaliseSafetyOccurrenceTimestamp } from '../../utils/safetyReportDateTime';
import { scholarshipLocalInput } from './scholarshipApi';
import { type Candidate,button,field,primary } from './scholarshipJourney';

export type ClockSettings={at:string; scenario:string; simulateOpen:boolean; useExample:boolean};
export const initialClock:ClockSettings={at:'',scenario:'applied',simulateOpen:true,useExample:false};
export function ScholarshipClockControls({home,clock,change}:{home?:Candidate;clock:ClockSettings;change:(c:ClockSettings)=>void}){
 const [time,setTime]=useState(''),[error,setError]=useState('');
 const selectTime=(iso:string)=>{setTime(scholarshipLocalInput(iso));change({...clock,at:iso});setError('');};
 return <section className="space-y-3 rounded-xl border border-blue-200 bg-blue-50 p-5">
   <h2 className="text-xl font-semibold">Administrator time preview</h2><p>Test a sample candidate using Bendigo time. The live schedule and real applications stay separate from this preview.</p>
   <label className="block">Sample candidate progress<select className={field} value={clock.scenario} onChange={e=>change({...clock,scenario:e.target.value})}>
     {Object.entries({new:'New applicant',applied:'Application submitted',read:'Reading finished',exam:'Exam submitted',booked:'Trial booked',panel:'Shortlisted',outcome:'Awarded after panel'}).map(([v,l])=><option key={v} value={v}>{l}</option>)}
   </select></label>
   <form className="flex flex-wrap items-end gap-2" onSubmit={e=>{e.preventDefault();try{const iso=normaliseSafetyOccurrenceTimestamp(time,'Australia/Sydney');if(iso)selectTime(iso);}catch(err){setError(String(err));}}}>
     <label>Test date and time<input type="datetime-local" required className={field} value={time} onChange={e=>setTime(e.target.value)}/></label><button className={primary}>Preview this time</button>
     <button type="button" className={button} onClick={()=>{setTime('');change({...clock,at:''});}}>Use current time</button>
   </form>
   <label className="block"><input type="checkbox" checked={clock.simulateOpen} onChange={e=>change({...clock,simulateOpen:e.target.checked})}/> Simulate an open, published round</label>
   {(!home?.study_at||home.preview_example)&&<label className="block"><input type="checkbox" checked={clock.useExample} onChange={e=>change({...clock,useExample:e.target.checked})}/> Use example dates starting 1 March because this round has no study date</label>}
   {home && <div className="flex flex-wrap gap-2">{[['Reading opens',home.study_at],['Exam opens',home.exam_at],['Exam closes',home.exam_end],['Booking opens',home.booking_at],['Booking closes',home.booking_closes],['Shortlist releases',home.panel_release]].map(([label,iso])=>iso?<button key={label} className={button} onClick={()=>selectTime(iso)}>{label}</button>:null)}</div>}
   {error&&<p role="alert">{error}</p>}
 </section>;
}
