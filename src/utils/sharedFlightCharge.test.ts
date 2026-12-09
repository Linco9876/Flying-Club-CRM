import assert from 'node:assert/strict';
import test from 'node:test';
import { sharedFlightAmounts } from './sharedFlightCharge.ts';

test('defaults to half each and gives the primary payer the extra cent', () => {
  assert.deepEqual(sharedFlightAmounts(345.01), { totalCents: 34501, primaryCents: 17251, secondCents: 17250 });
});
test('editing either amount keeps both shares equal to the final flight total', () => {
  assert.deepEqual(sharedFlightAmounts(345.01, { payer: 'second', dollars: '100.01' }),
    { totalCents: 34501, primaryCents: 24500, secondCents: 10001 });
  assert.deepEqual(sharedFlightAmounts(345.01, { payer: 'primary', dollars: '245' }),
    { totalCents: 34501, primaryCents: 24500, secondCents: 10001 });
});
test('empty, zero, overpayment and fractions of a cent do not create a share', () => {
  for (const dollars of ['', '0', '1.234', '-4', '345.01', '9999']) {
    assert.equal(sharedFlightAmounts(345.01, { payer: 'primary', dollars }).secondCents, null);
  }
});
