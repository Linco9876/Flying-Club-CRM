import assert from 'node:assert/strict';
import test from 'node:test';
import { filterActiveSafetyMembers, isActiveSafetyMember, matchesSafetyMembership } from './safetyMemberVisibility.ts';

test('archived users are excluded from safety participant lists', () => {
  const members = [
    { id: 'active', isActive: true },
    { id: 'legacy-active' },
    { id: 'archived', isActive: false },
  ];

  assert.deepEqual(filterActiveSafetyMembers(members).map(member => member.id), [
    'active',
    'legacy-active',
  ]);
});

test('only an explicit inactive flag archives a safety member', () => {
  assert.equal(isActiveSafetyMember({ isActive: false }), false);
  assert.equal(isActiveSafetyMember({ isActive: true }), true);
  assert.equal(isActiveSafetyMember({}), true);
});

test('membership filter separates current members from former and portal-only people', () => {
  const current = new Set(['full', 'junior', 'life']);
  const ids = ['full', 'junior', 'life', 'ceased', 'pending', 'portal-only'];
  assert.deepEqual(ids.filter(id => matchesSafetyMembership(id, 'current', current)), ['full','junior','life']);
  assert.deepEqual(ids.filter(id => matchesSafetyMembership(id, 'not_current', current)), ['ceased','pending','portal-only']);
  assert.deepEqual(ids.filter(id => matchesSafetyMembership(id, 'all', current)), ids);
});
