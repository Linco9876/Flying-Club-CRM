import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  getAllowedGroundSessionPaymentTypes,
  getGroundSessionHourlyRate,
  resolveBookingBillingSelection,
} from './groundSessionBilling.ts';

const paymentTypes = [
  {
    id: 'prepaid',
    name: 'Prepaid',
    active: true,
  },
  {
    id: 'payg',
    name: 'Pay As You Go',
    active: true,
  },
  {
    id: 'inactive',
    name: 'Inactive',
    active: false,
  },
];

const sessionRates = [
  { flightTypeId: 'prepaid', enabled: true, hourlyRate: 80 },
  { flightTypeId: 'payg', enabled: false, hourlyRate: 95 },
  { flightTypeId: 'inactive', enabled: true, hourlyRate: 100 },
];

test('ground-session bookings preserve the selected Payment Type when saved', () => {
  assert.deepEqual(resolveBookingBillingSelection({
    paymentTypeId: 'payg',
    paymentTypeName: 'Pay As You Go',
    derivedPaymentTypeName: 'Pay As You Go',
  }), {
    flightTypeId: 'payg',
    paymentType: 'Pay As You Go',
  });
});

test('voucher bookings keep their dedicated billing selection', () => {
  assert.deepEqual(resolveBookingBillingSelection({
    paymentTypeId: 'payg',
    paymentTypeName: 'Pay As You Go',
    derivedPaymentTypeName: 'Pay As You Go',
    isVoucherBooking: true,
  }), {
    flightTypeId: '',
    paymentType: 'Gift Voucher',
  });
});

test('hourly ground sessions offer only enabled payment types', () => {
  assert.deepEqual(
    getAllowedGroundSessionPaymentTypes(paymentTypes, 'flight_type_hourly', sessionRates)
      .map(type => type.id),
    ['prepaid'],
  );
});

test('fixed ground sessions retain all active payment types', () => {
  assert.deepEqual(
    getAllowedGroundSessionPaymentTypes(paymentTypes, 'fixed').map(type => type.id),
    ['prepaid', 'payg'],
  );
});

test('each ground-session type resolves its own rate for the selected Payment Type', () => {
  const briefingRates = [
    { flightTypeId: 'prepaid', enabled: true, hourlyRate: 80 },
    { flightTypeId: 'payg', enabled: true, hourlyRate: 95 },
  ];
  const simulatorRates = [
    { flightTypeId: 'prepaid', enabled: true, hourlyRate: 120 },
    { flightTypeId: 'payg', enabled: true, hourlyRate: 145 },
  ];

  assert.equal(getGroundSessionHourlyRate(briefingRates, 'payg'), 95);
  assert.equal(getGroundSessionHourlyRate(simulatorRates, 'payg'), 145);
  assert.equal(getGroundSessionHourlyRate(simulatorRates, 'missing'), 0);
});

test('logging saves a configured rate for approval without invoking an accounting service', () => {
  const hook = readFileSync(new URL('../hooks/useGroundSessionLogs.ts', import.meta.url), 'utf8');
  const form = readFileSync(new URL('../components/Bookings/GroundSessionLogModal.tsx', import.meta.url), 'utf8');
  assert.match(hook, /calculated_cost: financialCaptureEnabled \? expected_charge : null/);
  assert.match(form, /flight_type_id: requiresPaymentType/);
  assert.doesNotMatch(hook, /functions\.invoke|fetchUserPrepaidLedgerBalance/);
  assert.doesNotMatch(form, /Payment Method|pilotAccountMethod/);
});
