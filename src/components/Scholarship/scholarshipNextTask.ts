import type { Candidate } from './scholarshipJourney';

type NextTask = { step:number; title:string; opens?:string|null; closes?:string|null; available?:boolean; detail?:string };
export function scholarshipNextTask(h:Candidate):NextTask {
  const now=Date.parse(h.server_now);
  if(h.decision)return {step:6,title:'Your outcome is available',available:true};
  if(h.state==='archived')return {step:6,title:'This round is archived',detail:'Your recorded progress is shown below.'};
  if(h.panel_at)return {step:5,title:'Committee panel interview',opens:h.panel_at,detail:h.panel_location||undefined};
  if(h.reservation?.status==='confirmed' || h.trial_reviewed){
    if(h.reservation && now<Date.parse(h.reservation.start_time)+105*60_000)return {step:4,title:'Attend your trial flight and interview',opens:h.reservation.start_time,closes:new Date(Date.parse(h.reservation.start_time)+105*60_000).toISOString()};
    return {step:5,title:'Committee shortlist',opens:h.panel_release,detail:'The club will show any invitation here when it releases the shortlist.'};
  }
  if(h.legacy)return {step:4,title:'Historical interview record',detail:'Contact the club for help with your recorded interview.'};
  if(!h.submitted_at)return {step:1,title:h.applications_open?'Complete your application':'Applications are closed',opens:h.application_opens,closes:h.study_at,available:h.applications_open};
  if(h.exam_submitted){
    if(h.state!=='open')return {step:4,title:'Trial booking is currently closed',opens:h.booking_at,closes:h.booking_closes,detail:'Contact the club if you still need a slot.'};
    if(h.booking_closes && now>=Date.parse(h.booking_closes))return {step:4,title:'Trial booking has closed',closes:h.booking_closes,detail:'Contact the club if you still need an interview.'};
    return {step:4,title:'Book your trial flight and interview',opens:h.booking_at,closes:h.booking_closes,available:!!h.slots,detail:h.slots?.length===0?'The booking window is open. No interview slots are currently available.':undefined};
  }
  if(h.exam_end && now>=Date.parse(h.exam_end))return {step:3,title:'Exam window ended',closes:h.exam_end,detail:'Contact the club if you need assistance.'};
  if(h.study_completed_at || (h.exam_at && now>=Date.parse(h.exam_at)))return {step:3,title:'Sit the exam',opens:h.exam_at,closes:h.exam_end,available:!!h.questions};
  return {step:2,title:'Read the study material',opens:h.study_at,closes:h.exam_at,available:h.readable};
}
