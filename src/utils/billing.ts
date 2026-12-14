import { levyCharge, type AircraftLevy } from './aircraftLevies.ts';
import type { AircraftRate } from '../types/index.ts';

export type ChargeType = 'tach' | 'flat' | 'per_pax' | 'free' | 'not_used';

export interface BillingCalculationInput {
  rate?: Pick<AircraftRate, 'chargeType' | 'soloRate' | 'dualRate' | 'flatSurcharge' | 'weekendSurcharge'> & { levies?: AircraftLevy[] } | null;
  durationHours: number;
  isDual: boolean;
  externalInstructorName?: string | null;
  dualHours?: number | null;
  soloHours?: number | null;
  passengerCount?: number | null;
  startTime?: string | Date | null;
  timeZone?: string;
}

export const isPrepaidPaymentMethod = (paymentType?: string | null) => {
  const value = (paymentType || '').toLowerCase().replace(/[-_]/g, ' ').replace(/\s+/g, ' ').trim();
  return (
    value.includes('pilot account') ||
    value.includes('prepaid') ||
    value.includes('pre paid')
  );
};

export const isVoucherPaymentMethod = (paymentType?: string | null) => {
  const value = (paymentType || '').toLowerCase().replace(/[-_]/g, ' ');
  return value.includes('voucher') || value.includes('gift certificate');
};

export const isNoChargeRate = (chargeType?: ChargeType | null) =>
  chargeType === 'free' || chargeType === 'not_used';

export const isWeekend = (date?: string | Date | null, timeZone?: string) => {
  if (!date || !Number.isFinite(new Date(date).getTime())) return false;
  if (timeZone) {
    const day = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone }).format(new Date(date));
    return day === 'Sat' || day === 'Sun';
  }
  const day = new Date(date).getDay();
  return day === 0 || day === 6;
};

export const calculateFlightCost = ({
  rate,
  durationHours,
  isDual,
  externalInstructorName,
  dualHours,
  soloHours,
  passengerCount,
  startTime,
  timeZone,
}: BillingCalculationInput) => {
  if (!rate || isNoChargeRate(rate.chargeType)) return 0;

  const soloRate = Number(rate.soloRate) || 0;
  const dualRate = externalInstructorName ? soloRate : Number(rate.dualRate) || 0;
  const baseRate = isDual ? dualRate : soloRate;
  const flatSurcharge = Number(rate.flatSurcharge) || 0;
  const weekendSurcharge = isWeekend(startTime, timeZone) ? Number(rate.weekendSurcharge) || 0 : 0;
  const duration = Math.max(0, Number(durationHours) || 0);
  const passengers = Math.max(1, Number(passengerCount) || 1);

  let subtotal = 0;
  if (rate.chargeType === 'flat') {
    subtotal = baseRate;
  } else if (rate.chargeType === 'per_pax') {
    subtotal = baseRate * passengers;
  } else {
    const allocatedDual = Math.max(0, Number(dualHours) || 0);
    const allocatedSolo = Math.max(0, Number(soloHours) || 0);
    const hasCompleteAllocation = allocatedDual + allocatedSolo > 0
      && Math.abs((allocatedDual + allocatedSolo) - duration) <= 0.051;
    subtotal = hasCompleteAllocation
      ? (dualRate * allocatedDual) + (soloRate * allocatedSolo)
      : baseRate * duration;
  }

  return Math.max(0, Number((subtotal + flatSurcharge + weekendSurcharge + levyCharge(rate.levies || [], startTime, duration)).toFixed(2)));
};
