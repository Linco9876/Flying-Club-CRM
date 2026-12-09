import type { Endorsement, Licence } from '../types/index.ts';

export interface MemberCredentials {
  endorsements: Endorsement[];
  licences?: Licence[];
}

export function credentialDraftId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

export function credentialChanges<T extends { id: string }>(
  original: readonly T[],
  submitted: readonly T[],
) {
  const previous = new Map(original.map(row => [row.id, row]));
  const remaining = new Set(submitted.map(row => row.id));
  return {
    added: submitted.filter(row => !previous.has(row.id)),
    // The editors retain the original objects and replace only edited entries.
    changed: submitted.filter(row => previous.has(row.id) && previous.get(row.id) !== row),
    removed: original.filter(row => !remaining.has(row.id)).map(row => row.id),
  };
}

export function retainCorrectedLicenceIds(original: readonly Licence[], submitted: readonly Licence[]) {
  const originalIds = new Set(original.map(licence => licence.id));
  const submittedIds = new Set(submitted.map(licence => licence.id));
  const activeRemovals = new Map(
    original.filter(licence => licence.isActive && !submittedIds.has(licence.id))
      .map(licence => [licence.type.trim().toLowerCase(), licence]),
  );

  return submitted.map(licence => {
    if (originalIds.has(licence.id) || !licence.isActive || (licence.verificationStatus ?? 'verified') !== 'verified') return licence;
    const type = licence.type.trim().toLowerCase();
    const existing = activeRemovals.get(type);
    if (!existing) return licence;
    activeRemovals.delete(type);
    // Correct the active row in place to preserve evidence and avoid a duplicate active type.
    return {
      ...existing,
      type: licence.type,
      licenceNumber: Object.hasOwn(licence, 'licenceNumber') ? licence.licenceNumber : existing.licenceNumber,
      dateObtained: licence.dateObtained,
      expiryDate: licence.expiryDate,
      issuingAuthority: Object.hasOwn(licence, 'issuingAuthority') ? licence.issuingAuthority : existing.issuingAuthority,
    };
  });
}

const dateOnly = (date?: Date) => date?.toISOString().slice(0, 10) ?? null;

export function endorsementInsert(studentId: string, endorsement: Endorsement, instructorId: string | null) {
  return {
    id: endorsement.id,
    student_id: studentId,
    type: endorsement.type,
    date_obtained: dateOnly(endorsement.dateObtained),
    expiry_date: dateOnly(endorsement.expiryDate),
    instructor_id: instructorId,
    is_active: endorsement.isActive,
  };
}

export function licenceInsert(studentId: string, licence: Licence, staffId: string) {
  const verification = licence.verificationStatus ?? 'verified';
  return {
    id: licence.id,
    student_id: studentId,
    type: licence.type,
    licence_number: licence.licenceNumber || null,
    date_obtained: dateOnly(licence.dateObtained),
    expiry_date: dateOnly(licence.expiryDate),
    issuing_authority: licence.issuingAuthority || null,
    instructor_id: licence.instructorId || (verification === 'verified' ? staffId : null),
    source_course_id: licence.sourceCourseId || null,
    is_active: verification === 'verified' && licence.isActive,
    verification_status: verification,
    proof_document_id: licence.proofDocumentId || null,
    submitted_by: licence.submittedBy || null,
    verified_by: verification === 'pending' ? null : licence.verifiedBy || staffId,
    verified_at: verification === 'pending' ? null : licence.verifiedAt?.toISOString() || new Date().toISOString(),
    rejection_reason: licence.rejectionReason || null,
  };
}
