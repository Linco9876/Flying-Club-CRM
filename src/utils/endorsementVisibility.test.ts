import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_ENDORSEMENT_TYPES } from './pilotStatus.ts';
import { endorsementAuthority, relevantEndorsements } from './endorsementVisibility.ts';

test('RAAus, CASA and dual licence holders see only their matching sections', () => {
  const raaus = { type: 'RAAus Pilot Certificate', isActive: true };
  const casa = { type: 'CASA Private Pilot Licence (PPL)', isActive: true };
  assert.deepEqual(relevantEndorsements(DEFAULT_ENDORSEMENT_TYPES, []), []);
  const r = relevantEndorsements(DEFAULT_ENDORSEMENT_TYPES, [raaus]);
  const c = relevantEndorsements(DEFAULT_ENDORSEMENT_TYPES, [casa]);
  assert.ok(r.length > 0 && c.length > 0);
  assert.ok(r.every(type => endorsementAuthority(type) === 'RAAus'));
  assert.ok(c.every(type => endorsementAuthority(type) === 'CASA'));
  assert.equal(relevantEndorsements(DEFAULT_ENDORSEMENT_TYPES, [raaus, casa]).length, DEFAULT_ENDORSEMENT_TYPES.length);
});

test('licences awaiting verification can select endorsements; rejected or inactive ones cannot', () => {
  assert.ok(relevantEndorsements(DEFAULT_ENDORSEMENT_TYPES, [{ type: 'RAAus Pilot Certificate', verificationStatus: 'pending' }]).includes('Cross Country'));
  assert.deepEqual(relevantEndorsements(DEFAULT_ENDORSEMENT_TYPES, [{ type: 'RAAus Pilot Certificate', verificationStatus: 'rejected' }, { type: 'CASA Private Pilot Licence (PPL)', isActive: false }]), []);
  assert.equal(endorsementAuthority('Custom unknown endorsement'), null);
});
