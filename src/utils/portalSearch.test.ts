import test from 'node:test';
import assert from 'node:assert/strict';
import { portalSearchItems, searchPortalItems, normalisePortalSearch } from './portalSearch.ts';

test('plain language questions lead to the relevant task', () => {
  for (const [query, expected] of [['how do I book a flight', 'book'], ['where is my lost draft', 'drafts'], ['how do I pay membership', 'membership'], ['clock out', 'duty']]) {
    assert.equal(searchPortalItems(portalSearchItems, query)[0]?.id, expected, query);
  }
});
test('supports partial words and a small typo without unrelated fallback results', () => {
  assert.equal(searchPortalItems(portalSearchItems, 'membrship')[0]?.id, 'membership');
  assert.ok(searchPortalItems(portalSearchItems, 'acknow').some(item => item.id === 'acknowledge-supervision'));
  assert.deepEqual(searchPortalItems(portalSearchItems, 'zzzzzzzzzz'), []);
});
test('only searches the authorised input and normalises record query punctuation', () => {
  const memberItems = portalSearchItems.filter(item => ['dashboard', 'membership', 'calendar'].includes(item.permission));
  assert.ok(searchPortalItems(memberItems, 'draft').every(item => item.permission !== 'outstanding-records'));
  assert.equal(normalisePortalSearch('24-4852'), '24 4852');
  assert.equal(normalisePortalSearch('name%,(id.eq.secret)'), 'name id eq secret');
  assert.ok(searchPortalItems(memberItems, '').length <= 8);
});
