import { safetyReportOrganisationEmail } from './safetyReportEmail.ts';
Deno.test('organisation email includes report details, escapes HTML and uses local occurrence time',()=>{
  const message=safetyReportOrganisationEmail({id:'12345678-0000-4000-8000-000000000001',title:'Hazard <script>',description:'First line\nSecond line',report_type:'hazard',severity:'high',created_at:'2026-10-19T00:00:00Z',occurrence_at:'2026-10-19T00:00:00Z',injury_reported:false},'Reporter <Name>','24-4852','Australia/Sydney','https://portal.bendigoflyingclub.com.au');
  for(const expected of ['Reporter &lt;Name&gt;','Hazard &lt;script&gt;','24-4852','First line\nSecond line','11:00:00']) if(!message.html.includes(expected)) throw new Error(`Missing ${expected}`);
  if(message.html.includes('<script>') || message.subject.includes('Reporter')) throw new Error('Unsafe email content');
  if(!message.text.includes('View in portal: https://portal.bendigoflyingclub.com.au/safety')) throw new Error('Missing portal link');
});
