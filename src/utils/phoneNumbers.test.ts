import assert from 'node:assert/strict';
import test from 'node:test';
import { formatPhoneNumber, parsePhoneNumber, phoneSearchValues } from './phoneNumbers.ts';

test('Australian mobile numbers get the same display and dial target in each saved format', () => {
  for (const value of ['491570006', '0491570006', '0491-570-006', '+61 491 570 006', '+61 (0) 491 570 006', '61491570006', '0011 61 491 570 006', '0061 491 570 006']) {
    assert.deepEqual(parsePhoneNumber(value), { display: '0491 570 006', href: 'tel:+61491570006' }, value);
  }
});

test('Australian landlines get an area-code zero and retain a recognised extension', () => {
  for (const value of ['3 7010 0000', '0370100000', '+61 3 7010 0000', '(03) 7010 0000']) {
    assert.deepEqual(parsePhoneNumber(value), { display: '(03) 7010 0000', href: 'tel:+61370100000' }, value);
  }
  assert.deepEqual(parsePhoneNumber('0370100000 x42'), { display: '(03) 7010 0000 ext 42', href: 'tel:+61370100000;ext=42' });
  assert.equal(formatPhoneNumber('(07) 5550 1234'), '(07) 5550 1234');
  assert.equal(formatPhoneNumber('270100000'), '(02) 7010 0000');
  assert.equal(formatPhoneNumber('870100000'), '(08) 7010 0000');
});

test('Australian service numbers and international numbers retain their dialling prefixes', () => {
  assert.deepEqual(parsePhoneNumber('1300123456'), { display: '1300 123 456', href: 'tel:1300123456' });
  assert.deepEqual(parsePhoneNumber('1800-123-456'), { display: '1800 123 456', href: 'tel:1800123456' });
  assert.deepEqual(parsePhoneNumber('131234'), { display: '13 12 34', href: 'tel:131234' });
  assert.deepEqual(parsePhoneNumber('+64 21 023 4567'), { display: '+64 21 023 4567', href: 'tel:+64210234567' });
  assert.deepEqual(parsePhoneNumber('0011 44 (0)20 7946 0958'), { display: '+44 (0)20 7946 0958', href: 'tel:+442079460958' });
});

test('local-only, incomplete and non-number values stay readable without a guessed link', () => {
  assert.equal(formatPhoneNumber('70100000'), '7010 0000');
  for (const value of [null, '', '040', '0423 456 789 / 0423 456 788', 'x 91', 'ask office', '+01234', 'tel:+61491570006']) {
    assert.deepEqual(parsePhoneNumber(value), { display: value || '' }, String(value));
  }
  assert.equal(parsePhoneNumber('70100000').href, undefined);
});

test('phone search accepts the displayed and saved forms, including a compact restored number', () => {
  assert.deepEqual(phoneSearchValues(undefined, null, '491570006'), ['491570006', '0491 570 006', '0491570006']);
});
