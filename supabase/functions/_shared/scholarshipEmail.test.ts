import { assertEquals, assertStringIncludes } from 'jsr:@std/assert';
import { buildScholarshipEmail } from './scholarshipEmail.ts';
const sample = { name: 'Alex <Applicant>', email: 'alex@example.test', kind: 'confirmed' as const, start_time: '2026-09-20T23:00:00Z', contact_email: 'bfc@bendigoflyingclub.com.au', arrival_information: 'Arrive 15 minutes early.' };
Deno.test('confirmation includes both consecutive components, Sydney times and contact details', () => {
  const email = buildScholarshipEmail(sample);
  assertStringIncludes(email.text, 'Ground interview: 9:00 am – 9:45 am (45 minutes)');
  assertStringIncludes(email.text, 'Flight: 9:45 am – 10:45 am (1 hour)');
  assertStringIncludes(email.text, sample.contact_email);
  assertStringIncludes(email.html, 'Alex &lt;Applicant&gt;');
  assertEquals(email.html.includes('Alex <Applicant>'), false);
});
Deno.test('daylight saving and reschedule email use the new itinerary', () => {
  const email = buildScholarshipEmail({ ...sample, kind: 'rescheduled', start_time: '2026-12-01T22:00:00Z' });
  assertStringIncludes(email.subject, 'rescheduled');
  assertStringIncludes(email.text, '9:00 am – 9:45 am');
  assertStringIncludes(email.text.replace(',', ''), 'Wednesday 2 December 2026');
});
Deno.test('cancellation confirms both sessions were cancelled and omits arrival instructions', () => {
  const email = buildScholarshipEmail({ ...sample, kind: 'cancelled' });
  assertStringIncludes(email.text, 'Both the ground session and flight have been cancelled.');
  assertEquals(email.text.includes(sample.arrival_information), false);
});
