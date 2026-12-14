import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateFlightCost, isWeekend } from './billing.ts';

const tachRate = {
  chargeType: 'tach' as const,
  soloRate: 200,
  dualRate: 300,
  flatSurcharge: 0,
  weekendSurcharge: 0,
};

test('mixed tach flights charge their dual and solo portions at the correct rates', () => {
  assert.equal(calculateFlightCost({
    rate: tachRate,
    durationHours: 1.2,
    isDual: true,
    dualHours: 0.8,
    soloHours: 0.4,
  }), 320);
});

test('billing keeps the legacy whole-flight rate when no complete allocation is supplied', () => {
  assert.equal(calculateFlightCost({
    rate: tachRate,
    durationHours: 1.2,
    isDual: true,
  }), 360);
});

test('incomplete dates cannot crash zoned price previews', () => {
  for (const value of ['', 'not-a-date', new Date(NaN)]) {
    assert.equal(isWeekend(value, 'Australia/Sydney'), false);
    assert.equal(calculateFlightCost({ rate: tachRate, durationHours: 1, isDual: false, startTime: value, timeZone: 'Australia/Sydney' }), 200);
  }
});

test('an external flight check bills aircraft hire and the fuel levy for all dual hours', () => {
  const rate = { ...tachRate, levies: [{
    id: 'fuel', aircraft_id: 'aircraft', name: 'Fuel levy', reason: '', amount: 15, basis: 'hour' as const,
    starts_on: '2026-01-01', ends_on: '2026-12-31', enabled: true, flight_type_ids: ['payg'],
  }] };
  const flight = { rate, durationHours: 1.2, isDual: true, dualHours: 1.2, soloHours: 0, startTime: '2026-12-14' };
  assert.equal(calculateFlightCost({ ...flight, externalInstructorName: 'Alex Smith' }), 258);
  assert.equal(calculateFlightCost(flight), 378);
  assert.equal(calculateFlightCost({
    ...flight,
    rate: { ...tachRate, chargeType: 'flat' },
    externalInstructorName: 'Alex Smith',
  }), 200);
});
