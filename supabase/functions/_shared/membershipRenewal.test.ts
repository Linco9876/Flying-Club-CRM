import { assertEquals, assertStringIncludes } from 'jsr:@std/assert';
import { membershipLocalDate, renewalStage, renewalMessage, membershipFeeIsCovered } from './membershipRenewal.ts';
Deno.test('June invoice, July due and configured overdue reminders use only the current stage',()=>{
  const stage=(today:string)=>renewalStage(today,'2027-07-01','2027-08-30',[30,7],[7,30,45,55]);
  assertEquals(stage('2027-06-01'),{key:'upcoming-30',sms:false});
  assertEquals(stage('2027-07-01'),{key:'due',sms:true});
  assertEquals(stage('2027-07-08').key,'overdue-7');
  assertEquals(stage('2027-08-15').key,'overdue-45');
  assertEquals(stage('2027-08-25').key,'final');
});
Deno.test('final reminder follows the actual grace period rather than a hard-coded day',()=>{
  assertEquals(renewalStage('2027-07-26','2027-07-01','2027-07-31',[30],[7,30,55]).key,'final');
});
Deno.test('dates use Melbourne midnight including daylight saving',()=>{
  assertEquals(membershipLocalDate(new Date('2027-05-31T14:00:00Z')),'2027-06-01');
  assertEquals(membershipLocalDate(new Date('2027-01-01T13:00:00Z')),'2027-01-02');
});
Deno.test('optional donation cannot block a paid fee but mismatched totals cannot clear membership',()=>{
  assertEquals(membershipFeeIsCovered({Status:'AUTHORISED',Total:155,AmountDue:5},150,5),true);
  assertEquals(membershipFeeIsCovered({Status:'AUTHORISED',Total:155,AmountDue:5.01},150,5),false);
  assertEquals(membershipFeeIsCovered({Status:'VOIDED',Total:155,AmountDue:0},150,5),false);
  assertEquals(membershipFeeIsCovered({Status:'AUTHORISED',Total:200,AmountDue:5},150,5),false);
});
Deno.test('final email and SMS identify the cancellation weekday and date and payment link',()=>{
  const result=renewalMessage({name:'Member <test>',stage:'final',due:'2027-07-01',cancellation:'2027-08-30',balance:50,url:'https://portal.bendigoflyingclub.com.au/membership?renewal=test',autoRenew:false,useCreditFirst:false});
  assertStringIncludes(result.text,'Monday 30 August 2027');
  assertStringIncludes(result.sms,'Monday 30 August 2027');
  assertStringIncludes(result.html,'Member &lt;test&gt;');
  assertStringIncludes(result.text,'$50.00');
});
Deno.test('automatic payment notice respects explicit credit preference',()=>{
  const base={name:'Member',stage:'upcoming-30',due:'2027-07-01',cancellation:'2027-08-30',balance:150,url:'https://example.com',autoRenew:true,useCreditFirst:false};
  assertStringIncludes(renewalMessage(base).text,'will not be used automatically');
  assertStringIncludes(renewalMessage({...base,useCreditFirst:true}).text,'credit will be applied first');
});
