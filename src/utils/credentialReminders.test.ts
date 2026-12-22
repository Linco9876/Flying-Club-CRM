import assert from 'node:assert/strict';
import test from 'node:test';
import { reminderIsHidden, medicalReminderKey, routineCredentialConcerns } from './credentialReminders.ts';
import { bookingCredentialContext } from './bookingCredentialContext.ts';
import type { Student } from '../types/index.ts';
import type { SafetyComplianceSummary } from './safetyCompliance.ts';

const now = new Date('2026-11-14T01:00:00Z');
test('dismissal is per credential and stays off until re-enabled', () => {
  const preferences = [{ notice_key: 'raaus-membership', label: 'RAAus membership', dismissed: true, remind_after: null }];
  assert.equal(reminderIsHidden(preferences, 'raaus-membership', now), true);
  assert.equal(reminderIsHidden(preferences, 'bfr:casa', now), false);
  assert.equal(reminderIsHidden(preferences, 'raaus-membership', new Date('2030-01-01')), true);
  assert.equal(reminderIsHidden([{ ...preferences[0], dismissed: false }], 'raaus-membership', now), false);
  assert.notEqual(medicalReminderKey('CASA Class 2'), medicalReminderKey('RAAus Medical Declaration'));
});
test('snooze ends at its exact time; invalid or missing preferences never suppress warnings', () => {
  const preference = { notice_key: 'bfr:raaus', label: 'BFR', dismissed: false, remind_after: now.toISOString() };
  assert.equal(reminderIsHidden([preference], 'bfr:raaus', new Date(now.getTime() - 1)), true);
  assert.equal(reminderIsHidden([preference], 'bfr:raaus', now), false);
  assert.equal(reminderIsHidden([{ ...preference, remind_after: 'invalid' }], 'bfr:raaus', now), false);
  assert.equal(reminderIsHidden([], 'bfr:raaus', now), false);
});
test('the booking RAAus membership warning applies to Tecnams with RAAus requirements', () => {
  assert.deepEqual(bookingCredentialContext({ registration: 'VH-ABC', make: 'Piper' }), { reviewAuthority: 'casa', requireRaausMembership: false });
  assert.deepEqual(bookingCredentialContext({ registration: '24-4851', make: 'Tecnam' }), { reviewAuthority: 'raaus', requireRaausMembership: true });
  assert.equal(bookingCredentialContext({ registration: 'VH-ABC', make: 'Tecnam' }).requireRaausMembership, false);
  assert.equal(bookingCredentialContext({ registration: 'VH-ABC', make: 'Tecnam', requiredAllLicenceTypes: ['RAAus Pilot Certificate'] }).requireRaausMembership, true);
  assert.equal(bookingCredentialContext({ registration: '' }).requireRaausMembership, false);
});
test('CASA review reminder is separate and routine processing does not mutate booking concerns', () => {
  const person = { id: 'test', lastCasaAfrDate: new Date(2020, 0, 1) } as Student;
  const summary = { concerns: [{ type: 'licence', label: 'RAAus expired', severity: 'blocked', message: 'Expired' }], medicalStatus: { state: 'current' } } as SafetyComplianceSummary;
  const before = JSON.stringify(summary);
  const notices = routineCredentialConcerns(person, summary, now);
  assert.ok(notices.some(item => item.reminderKey === 'bfr:casa'));
  assert.ok(notices.some(item => item.reminderKey === 'raaus-membership'));
  assert.equal(JSON.stringify(summary), before);
});
