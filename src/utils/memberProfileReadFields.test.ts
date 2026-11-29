import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readEmergencyContact, readMemberBirthdate } from './memberProfileReadFields.ts';
test('preserves custom relationships exactly', () => {
  assert.deepEqual(readEmergencyContact({emergency_contact_name:'Leesa',emergency_contact_phone:'123',emergency_contact_relationship:'Wife'}),{name:'Leesa',phone:'123',relationship:'Wife'});
});
test('account contact wins over legacy contact without mixing people', () => {
  assert.deepEqual(readEmergencyContact({emergency_contact_name:'New person'}, {emergency_contact_name:'Old person',emergency_contact_phone:'123',emergency_contact_relationship:'Spouse'}),{name:'New person',phone:'',relationship:''});
});
test('partial details remain visible and are not lost on editing', () => {
  assert.deepEqual(readEmergencyContact({emergency_contact_phone:'123'}),{name:'',phone:'123',relationship:''});
});
test('falls back to whole legacy contact only when account has none', () => {
  assert.deepEqual(readEmergencyContact({}, {emergency_contact_name:'Legacy',emergency_contact_relationship:'Friend'}),{name:'Legacy',phone:'',relationship:'Friend'});
  assert.equal(readEmergencyContact({}, {}),undefined);
});

test('explicit contact clear cannot fall back to legacy details', () => {
  assert.equal(readEmergencyContact({emergency_contact_updated_at:'2026-11-23',emergency_contact_name:null,emergency_contact_phone:null,emergency_contact_relationship:null},{emergency_contact_name:'Stale person',emergency_contact_phone:'111'}),undefined);
});
test('explicit birthdate clear remains empty, untouched legacy dates remain available', () => {
  assert.equal(readMemberBirthdate({birthdate_updated_at:'2026-11-23',date_of_birth:null},{date_of_birth:'1980-01-01'}),null);
  assert.equal(readMemberBirthdate({date_of_birth:null},{date_of_birth:'1980-01-01'}),'1980-01-01');
  assert.equal(readMemberBirthdate({date_of_birth:'1990-02-03'},{date_of_birth:'1980-01-01'}),'1990-02-03');
});
