export type ScholarshipStageEmail = {
  year:number; name:string; email:string; contact_email:string;
  stage:'reading'|'exam'; kind:'opening'|'deadline'; opens_at:string; closes_at:string;
};
const escape = (s:string) => s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export function buildScholarshipStageEmail(d:ScholarshipStageEmail){
  const stage=d.stage==='reading'?'reading period':'exam';
  const date=new Intl.DateTimeFormat('en-AU',{timeZone:'Australia/Sydney',weekday:'long',day:'numeric',month:'long',year:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'}).format(new Date(d.closes_at));
  const subject=`BFC Scholarship ${d.year} — ${stage} ${d.kind==='opening'?'now open':'closes soon'}`;
  const url=`https://portal.bendigoflyingclub.com.au/scholarship?year=${d.year}`;
  const lines=[`Hi ${d.name||'there'},`,d.kind==='opening'?`Your scholarship ${stage} is now open.`:`Your scholarship ${stage} closes within 24 hours and is still incomplete.`,
    `Closes ${date}. All times are Bendigo local time.`,
    d.stage==='reading'?'Read the study material, then select “I have finished reading” in your progress portal.':'Your answers save automatically as you work. Select “Submit exam” before the deadline to finish. Saving answers does not submit your exam.',
    `Open your progress portal: ${url}`,`Sign in with ${d.email} and request a fresh email code.`,
    `For help, email ${d.contact_email}.`];
  return {subject,text:lines.join('\n\n'),html:`<html><body><h1>Bendigo Flying Club Scholarship</h1>${lines.map(l=>`<p>${escape(l)}</p>`).join('')}<p><a href="${url}">Open your progress portal</a></p></body></html>`};
}
