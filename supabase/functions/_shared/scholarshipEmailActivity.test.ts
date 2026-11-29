import { assertEquals } from 'jsr:@std/assert';
import { normaliseScholarshipEvent,matchHistoricalScholarshipMessage } from './scholarshipEmailActivity.ts';
const sample={email:'APPLICANT@example.invalid',messageId:'<test>',event:'clicks',date:'2026-11-06T00:00:00Z',link:'https://portal.example/scholarship?session=secret#code',ip:'192.0.2.1'};
Deno.test('provider events normalise safely without persisting tracking tokens or IP addresses',()=>{
 const result=normaliseScholarshipEvent(sample)!;
 assertEquals(result.event,'click');assertEquals(result.link,'https://portal.example/scholarship');assertEquals(result.email,'applicant@example.invalid');assertEquals('ip' in result,false);
 assertEquals(normaliseScholarshipEvent({...sample,link:'javascript:alert(1)'})?.link,null);
 assertEquals(normaliseScholarshipEvent({...sample,date:'invalid'}),null);
 assertEquals(normaliseScholarshipEvent({...sample,event:'unexpected'}),null);
 assertEquals(normaliseScholarshipEvent({...sample,event:'loadedByProxy'})?.event,'loadedByProxy');
 assertEquals(normaliseScholarshipEvent({...sample,event:'softBounces'})?.event,'softBounce');
});
Deno.test('historical message mapping requires unique exact recipient and subject plus nearby send time',()=>{
 const m={email:'applicant@example.invalid',subject:'Scholarship interview',accepted_at:sample.date};
 const row={...sample,subject:m.subject};
 assertEquals(matchHistoricalScholarshipMessage(m,[row]),'<test>');
 assertEquals(matchHistoricalScholarshipMessage(m,[row,{...row,messageId:'<another>'}]),null);
 assertEquals(matchHistoricalScholarshipMessage(m,[{...row,email:'someoneelse@example.invalid'}]),null);
 assertEquals(matchHistoricalScholarshipMessage(m,[{...row,subject:'Membership'}]),null);
 assertEquals(matchHistoricalScholarshipMessage(m,[{...row,date:'2026-11-05T00:00:00Z'}]),null);
});
