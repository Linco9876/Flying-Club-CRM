import assert from 'node:assert/strict';
import test from 'node:test';
import { clampCalendarSelection } from './calendarSelection.ts';

test('selection stops before an unavailable interval in either direction', () => {
  const blocked = (slot: number) => slot >= 4 && slot < 8;
  assert.equal(clampCalendarSelection(1, 10, blocked), 3);
  assert.equal(clampCalendarSelection(10, 1, blocked), 8);
});
test('authorised selection crosses roster time when it is not blocked', () => {
  assert.equal(clampCalendarSelection(4, 10, () => false), 10);
  assert.equal(clampCalendarSelection(8, 1, () => false), 1);
});
test('selection can shrink after meeting the boundary and keeps a single slot', () => {
  assert.equal(clampCalendarSelection(1, 2, slot => slot >= 4), 2);
  assert.equal(clampCalendarSelection(3, 9, slot => slot >= 4), 3);
  assert.equal(clampCalendarSelection(3, 3, () => false), 3);
});
