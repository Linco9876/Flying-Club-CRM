export type SplitDestination = 'payment' | 'maintenance' | 'bfc_ops' | 'complimentary';
export interface FlightChargeAllocation {
  destination: SplitDestination;
  paymentMethodId?: string;
  value: number;
  reason?: string;
}
export interface FlightChargeSplit {
  basis: 'hours' | 'amount';
  allocations: FlightChargeAllocation[];
}

export function initialFlightChargeSplit(hours: number, paymentMethodId?: string): FlightChargeSplit {
  return {
    basis: 'hours',
    allocations: [
      { destination: 'payment', paymentMethodId, value: hours },
      { destination: 'bfc_ops', value: 0, reason: '' },
    ],
  };
}

export function priceFlightChargeSplit(split: FlightChargeSplit, hours: number, gross: number) {
  if (!Number.isFinite(hours) || hours <= 0 || !Number.isFinite(gross) || gross <= 0) throw new Error('Enter flight time and a positive flight charge before splitting.');
  if (!['hours', 'amount'].includes(split.basis)) throw new Error('Choose hours or dollars.');
  if (split.allocations.length < 2 || split.allocations.length > 12) throw new Error('Add between 2 and 12 allocations.');
  const scale = split.basis === 'hours' ? 1000 : 100;
  const target = Math.round((split.basis === 'hours' ? hours : gross) * scale);
  let units = 0;
  let centsAllocated = 0;
  const grossCents = Math.round(gross * 100);
  const rows = split.allocations.map((row, index) => {
    if (!Number.isFinite(row.value) || row.value <= 0) throw new Error('Each allocation must be greater than zero.');
    if (!['payment', 'maintenance', 'bfc_ops', 'complimentary'].includes(row.destination)) throw new Error('Choose a valid allocation.');
    if (row.destination === 'payment' && !row.paymentMethodId) throw new Error('Choose a payment method for each member portion.');
    if (row.destination !== 'payment' && !row.reason?.trim()) throw new Error('Enter a reason for each club-funded portion.');
    const valueUnits = Math.round(row.value * scale);
    units += valueUnits;
    const cents = index === split.allocations.length - 1
      ? grossCents - centsAllocated
      : split.basis === 'amount' ? valueUnits : Math.round(grossCents * valueUnits / target);
    centsAllocated += cents;
    return { ...row, amount: cents / 100 };
  });
  if (units !== target) throw new Error(`Allocations must total ${split.basis === 'hours' ? `${hours.toFixed(1)} hours` : `$${gross.toFixed(2)}`}.`);
  if (rows.some(row => row.amount <= 0)) throw new Error('Each allocation must be worth at least one cent.');
  return { rows, memberAmount: rows.filter(row => row.destination === 'payment').reduce((sum, row) => Math.round((sum + row.amount) * 100) / 100, 0), gross };
}
