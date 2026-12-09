import { supabase } from './supabase';
import { inferLicenceIssuingAuthority } from '../utils/credentialDropdowns';
import { credentialChanges, endorsementInsert, licenceInsert, retainCorrectedLicenceIds, type MemberCredentials } from '../utils/memberCredentialChanges';

export async function saveMemberCredentials(
  studentId: string,
  original: MemberCredentials,
  submitted: MemberCredentials,
  actorId: string,
  canManageCredentials: boolean,
) {
  const endorsements = credentialChanges(original.endorsements, submitted.endorsements);
  const originalLicences = original.licences ?? [];
  const licences = credentialChanges(originalLicences, retainCorrectedLicenceIds(originalLicences, submitted.licences ?? []));
  if (!canManageCredentials && (
    studentId !== actorId ||
    endorsements.removed.length ||
    licences.added.length || licences.changed.length || licences.removed.length
  )) {
    throw new Error('Only staff can remove saved endorsements or change licence records. Submit licence evidence in My Profile.');
  }

  if (endorsements.added.length) {
    const { error } = await supabase.from('endorsements').upsert(
      endorsements.added.map(item => endorsementInsert(studentId, item, canManageCredentials ? actorId : null)),
      { onConflict: 'id', ignoreDuplicates: true },
    );
    if (error) throw error;
  }

  if (canManageCredentials && licences.added.length) {
    const { error } = await supabase.from('licences').upsert(
      licences.added.map(item => licenceInsert(studentId, {
        ...item,
        issuingAuthority: Object.hasOwn(item, 'issuingAuthority')
          ? item.issuingAuthority
          : inferLicenceIssuingAuthority(item.type),
      }, actorId)),
      { onConflict: 'id', ignoreDuplicates: true },
    );
    if (error) throw error;
  }

  if (canManageCredentials) {
    for (const licence of licences.changed) {
      const { type, licence_number, date_obtained, expiry_date, issuing_authority, verification_status, is_active, verified_by, verified_at, instructor_id, rejection_reason } =
        licenceInsert(studentId, licence, actorId);
      const { error } = await supabase.from('licences')
        .update({
          type, licence_number, date_obtained, expiry_date, issuing_authority,
          verification_status, is_active, verified_by, verified_at, instructor_id, rejection_reason,
        })
        .eq('student_id', studentId).eq('id', licence.id).select('id').single();
      if (error) throw error;
    }
    if (endorsements.removed.length) {
      const { error } = await supabase.from('endorsements').delete()
        .eq('student_id', studentId).in('id', endorsements.removed);
      if (error) throw error;
    }
    if (licences.removed.length) {
      const { error } = await supabase.from('licences').delete()
        .eq('student_id', studentId).in('id', licences.removed);
      if (error) throw error;
    }
  }
}
