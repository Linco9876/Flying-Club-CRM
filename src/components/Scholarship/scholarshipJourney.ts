import { scholarshipApi, scholarshipDate, scholarshipTime } from './scholarshipApi';

export type Question = { prompt: string; options: string[]; correct: number | null; studyPages?: string; reviewFlag?: string };
export type Program = { year: number; outcomes_released:string|null; published: boolean; study_at: string|null; booking_at: string|null; panel_release: string|null; material_path: string|null; material_name: string|null; questions: Question[] };
export const applicationFields = [
  ['name','Full name'], ['phone','Phone number'], ['locality','Town or suburb'], ['age','Age'],
  ['motivation','Why would you like to learn to fly?'], ['goals','What are your aviation goals?'],
  ['contribution','What would this scholarship mean to you, and how would you like to contribute to the club?'],
] as const;
export type Candidate = {
  year:number; server_now:string; state:string; contact:string; published:boolean; study_at:string|null; exam_at:string|null; exam_end:string|null;
  booking_at:string|null; booking_closes?:string|null; application_opens?:string|null; study_completed_at?:string|null; preview_example?:boolean;
  panel_release:string|null; applications_open:boolean; email?:string; form?:Record<string,string>;
  submitted_at?:string; legacy?:boolean; readable?:boolean; questions?:Omit<Question,'correct'>[]; answers?:(number|null)[];
  exam_saved_at?:string|null; exam_submitted?:string; exam_score?:number|null; trial_reviewed?:string; reservation?:{start_time:string;status:string};
  slots?:{id:string;start_time:string}[]; panel_at?:string; panel_location?:string; decision?:string;
};
export type Application = { id:string;year:number;email:string;form:Record<string,string>;submitted_at:string|null;legacy:boolean;
  exam_submitted:string|null;exam_score:number|null;trial_score:number|null;trial_notes:string|null;trial_reviewed:string|null;
  panel_at:string|null;panel_location:string|null;decision:string|null;panel_members:{name:string;email:string;notes:string|null;score:number|null}[] };
export const when = (iso?:string|null) => iso ? scholarshipDate(iso)+' · '+scholarshipTime(iso) : 'Date to be announced';
export const field = 'mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900 dark:bg-gray-800 dark:text-gray-100';
export const button = 'rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold disabled:opacity-50';
export const primary = 'rounded-lg bg-blue-700 px-4 py-2 font-semibold text-white disabled:opacity-50';
export async function openMaterial(action:'study-read'|'material-preview',payload:object) {
  const page=window.open('about:blank','_blank');
  if(page)page.opener=null;
  try {const {url}=await scholarshipApi<{url:string}>(action,payload);if(page)page.location.replace(url);else window.location.assign(url);}
  catch(e){page?.close();throw e;}
}
