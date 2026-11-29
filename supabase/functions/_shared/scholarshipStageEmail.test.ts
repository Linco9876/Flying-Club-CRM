import { assertEquals, assertStringIncludes } from 'jsr:@std/assert';
import { buildScholarshipStageEmail } from './scholarshipStageEmail.ts';
const sample={year:2027,name:'Alex <Candidate>',email:'alex@example.invalid',contact_email:'bfc@bendigoflyingclub.com.au',stage:'reading' as const,kind:'opening' as const,opens_at:'2027-03-01T22:00:00Z',closes_at:'2027-03-15T22:00:00Z'};
Deno.test('reading opening has year link, completion instruction and local deadline',()=>{
 const e=buildScholarshipStageEmail(sample);
 assertStringIncludes(e.subject,'reading period now open');
 assertStringIncludes(e.text,'I have finished reading');
 assertStringIncludes(e.text,'scholarship?year=2027');
 assertStringIncludes(e.text,'9:00 am');
 assertStringIncludes(e.html,'Alex &lt;Candidate&gt;');
 assertEquals(e.html.includes('Alex <Candidate>'),false);
});
Deno.test('exam deadline explains autosave does not submit and does not promise exactly 24 hours',()=>{
 const e=buildScholarshipStageEmail({...sample,stage:'exam',kind:'deadline'});
 assertStringIncludes(e.subject,'exam closes soon');
 assertStringIncludes(e.text,'closes within 24 hours');
 assertStringIncludes(e.text,'Saving answers does not submit your exam');
 assertStringIncludes(e.text,sample.contact_email);
});
