import assert from 'node:assert/strict';
import test from 'node:test';
import type { Endorsement, Licence } from '../types/index.ts';
import { credentialChanges, credentialDraftId, endorsementInsert, licenceInsert, retainCorrectedLicenceIds } from './memberCredentialChanges.ts';

test('editing member details saves only newly added endorsements', () => {
  const awarded: Endorsement = { id: 'awarded', type: 'RAAus Passenger', instructorId: 'instructor', isActive: true };
  const declared: Endorsement = { id: credentialDraftId(), type: 'CASA Tailwheel', isActive: true };
  assert.deepEqual(credentialChanges([awarded], [awarded, declared]), {
    added: [declared], changed: [], removed: [],
  });
  assert.deepEqual(endorsementInsert('member', declared, null), {
    id: declared.id, student_id: 'member', type: 'CASA Tailwheel',
    date_obtained: null, expiry_date: null, instructor_id: null, is_active: true,
  });
});

test('approving a pending licence preserves its record and proof document IDs', () => {
  const pending: Licence = {
    id: 'existing', type: 'RAAus RPC', proofDocumentId: 'proof', submittedBy: 'member',
    isActive: false, verificationStatus: 'pending',
  };
  const approved: Licence = {
    ...pending, isActive: true, verificationStatus: 'verified', verifiedAt: new Date('2026-11-30T00:00:00Z'),
  };
  assert.deepEqual(credentialChanges([pending], [approved]), { added: [], changed: [approved], removed: [] });
  const record = licenceInsert('member', approved, 'staff');
  assert.equal(record.id, 'existing');
  assert.equal(record.proof_document_id, 'proof');
  assert.equal(record.submitted_by, 'member');
  assert.equal(record.verified_by, 'staff');
});

test('removal is scoped to the items visible when the editor opened', () => {
  const first = { id: 'saved-endorsement' };
  const second = { id: 'retained-endorsement' };
  assert.deepEqual(credentialChanges([first, second], [second]).removed, [first.id]);
});

test('correcting an active licence preserves its evidence and avoids a duplicate active row', () => {
  const existing: Licence = {
    id: 'original', type: 'RAAus Pilot Certificate', licenceNumber: 'old-number',
    proofDocumentId: 'proof', sourceCourseId: 'course', verifiedBy: 'staff', isActive: true,
    verificationStatus: 'verified',
  };
  const replacement: Licence = {
    id: 'draft', type: 'RAAus Pilot Certificate', licenceNumber: 'corrected-number', isActive: true,
  };
  const corrected = retainCorrectedLicenceIds([existing], [replacement]);
  assert.deepEqual(corrected, [{
    ...existing, licenceNumber: 'corrected-number', dateObtained: undefined,
    expiryDate: undefined, issuingAuthority: undefined,
  }]);
  assert.deepEqual(credentialChanges([existing], corrected), { added: [], changed: corrected, removed: [] });
});

test('correcting a licence from the student editor keeps its number and issuer', () => {
  const existing: Licence = {
    id: 'saved', type: 'Foreign PPL', licenceNumber: 'original-number',
    issuingAuthority: 'Overseas authority', isActive: true,
  };
  const corrected = retainCorrectedLicenceIds([existing], [{
    id: 'draft', type: existing.type, isActive: true, expiryDate: new Date('2028-01-01'),
  }]);
  const changes = licenceInsert('student', corrected[0], 'staff');
  assert.equal(changes.licence_number, existing.licenceNumber);
  assert.equal(changes.issuing_authority, existing.issuingAuthority);
  assert.equal(changes.expiry_date, '2028-01-01');
});
