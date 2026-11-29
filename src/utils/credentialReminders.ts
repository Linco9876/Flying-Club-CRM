import type { Student } from '../types';
import type { SafetyConcern, SafetyComplianceSummary } from './safetyCompliance';
import { medicalRecordCurrency, type MedicalRecord } from './medicalRecords.ts';

export interface CredentialReminderPreference {
  notice_key: string;
  label: string;
  dismissed: boolean;
  remind_after: string | null;
}
export const medicalReminderKey = (name?: string | null) => `medical:${(name || 'medical').trim().toLowerCase()}`;
export const reminderIsHidden = (preferences: CredentialReminderPreference[], key?: string | null, now = new Date()) =>
  Boolean(key && preferences.some(item => item.notice_key === key && (item.dismissed || (item.remind_after && new Date(item.remind_after) > now))));

export const concernReminderKey = (concern: SafetyConcern, medicalName?: string | null) =>
  concern.type === 'licence' ? 'raaus-membership' : concern.type === 'bfr' ? 'bfr:raaus' : concern.type === 'medical' ? medicalReminderKey(medicalName) : null;

export interface RoutineConcern extends SafetyConcern { reminderKey?: string | null }

// Separate presentation from the safety summary used to authorise bookings.
export function routineCredentialConcerns(person: Student, summary: SafetyComplianceSummary, now = new Date()): RoutineConcern[] {
  const records = person.medicalRecords || [];
  const result: RoutineConcern[] = summary.concerns.filter(item => item.type !== 'medical' || !records.length).map(item => ({
    ...item,
    reminderKey: item.type === 'medical' && !['expired', 'expiring'].includes(summary.medicalStatus.state) ? null : concernReminderKey(item, person.medicalType),
  }));
  for (const record of records) {
    if (!['active', 'verified', 'legacy'].includes(record.status)) continue;
    const currency = medicalRecordCurrency(record as MedicalRecord, person.dateOfBirth, now);
    if (!['expired', 'expiring'].includes(currency.state)) continue;
    result.push({ type: 'medical', severity: currency.state === 'expired' ? 'lapsed' : 'warning',
      label: `${record.medical_type} ${currency.state === 'expired' ? 'expired' : 'expires soon'}`,
      message: currency.effectiveExpiry ? `Recorded expiry: ${currency.effectiveExpiry.toLocaleDateString('en-AU')}.` : currency.label,
      reminderKey: medicalReminderKey(record.medical_type), days: currency.daysRemaining ?? undefined });
  }
  // Restrictions and missing evidence stay visible; they are not expiry reminders.
  if (records.length) for (const concern of summary.concerns.filter(item => item.type === 'medical')) {
    if (!result.some(item => item.type === 'medical') || (summary.medicalStatus as { needsReview?: boolean }).needsReview) result.push({ ...concern, reminderKey: null });
  }
  if (person.lastCasaAfrDate) {
    const due = new Date(person.lastCasaAfrDate);
    due.setFullYear(due.getFullYear() + 2);
    const today = new Date(now); today.setHours(0, 0, 0, 0);
    const days = Math.ceil((due.getTime() - today.getTime()) / 86400000);
    if (days <= 60) result.push({ type: 'bfr', severity: days < 0 ? 'lapsed' : 'warning', label: 'CASA flight review',
      message: `Your CASA flight review ${days < 0 ? 'was' : 'is'} due on ${due.toLocaleDateString('en-AU')}.`, days, reminderKey: 'bfr:casa' });
  }
  return result;
}
