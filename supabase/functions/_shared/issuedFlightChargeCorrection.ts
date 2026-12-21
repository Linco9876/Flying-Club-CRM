import {
  cleanFlightText as clean, flightHireHours, flightInvoiceBasis, ManualFlightReviewError, type ReviewedHourlyRates,
} from './manualFlightInvoiceQuote.ts';
import { invoiceLineAmount } from './xeroFlightInvoiceAmounts.ts';

export function priceIssuedFlightCorrection(flight: any, approved: any, body: any, hourlyAllowed: boolean) {
  const reason = clean(body.reason);
  if (reason.length < 5 || reason.length > 500) {
    throw new ManualFlightReviewError('Enter the reason for correcting this charge (5–500 characters).');
  }

  const { chargeCorrection: _pending, ...original } = approved;
  const hireTotal = body.reviewedHireCents;
  const hourly = body.reviewedHourlyRates;
  if ((hireTotal !== undefined) === (hourly !== undefined)) {
    throw new ManualFlightReviewError('Enter a corrected hire total or corrected hourly rates.');
  }

  let hireCents = hireTotal;
  let reviewedHourlyRates: ReviewedHourlyRates | undefined;
  let { soloRate, dualRate } = original;
  if (hourly !== undefined) {
    if (!hourlyAllowed || hourly === null || typeof hourly !== 'object' || Array.isArray(hourly) ||
        Object.keys(hourly).some(key => key !== 'soloCents' && key !== 'dualCents')) {
      throw new ManualFlightReviewError('Enter the corrected hire total for this invoice.');
    }
    const hours = flightHireHours(flight);
    const { soloCents, dualCents } = hourly as ReviewedHourlyRates;
    const valid = (value: number | undefined, duration: number) => value === undefined ||
      (Number.isSafeInteger(value) && value >= 0 && duration > 0);
    if ((soloCents === undefined && dualCents === undefined) ||
        !valid(soloCents, hours.solo) || !valid(dualCents, hours.dual) ||
        !Number.isFinite(soloRate) || !Number.isFinite(dualRate)) {
      throw new ManualFlightReviewError('Enter valid hourly rates for the parts of the flight being charged.');
    }

    // Reprice only the hours entered. The original fixed surcharges and levies still apply.
    const difference = (soloCents === undefined ? 0 : hours.solo * (soloCents - Math.round(soloRate * 100))) +
      (dualCents === undefined ? 0 : hours.dual * (dualCents - Math.round(dualRate * 100)));
    hireCents = Math.round(original.hireCents + difference);
    if (soloCents !== undefined) soloRate = soloCents / 100;
    if (dualCents !== undefined) dualRate = dualCents / 100;
    reviewedHourlyRates = { soloCents, dualCents };
  }

  const totalCents = hireCents + original.levyCents + (original.scholarshipCents ?? 0);
  const quantity = original.lines?.hire?.quantity;
  if (!Number.isSafeInteger(hireCents) || hireCents <= 0 || !Number.isSafeInteger(totalCents) ||
      !Number.isSafeInteger(original.levyCents) || original.levyCents < 0 || !Number.isFinite(quantity) || quantity <= 0) {
    throw new ManualFlightReviewError('Enter a valid corrected aircraft hire amount.');
  }
  if (totalCents === original.totalCents) {
    throw new ManualFlightReviewError('The corrected amount must differ from the approved charge.');
  }

  const hire = invoiceLineAmount(hireCents, quantity);
  const payload = original.payload?.LineItems?.length ? {
    ...original.payload,
    LineItems: original.payload.LineItems.map((line: any, index: number) =>
      index === 0 ? { ...line, Quantity: hire.quantity, UnitAmount: hire.unitAmount } : line),
  } : original.payload;

  return {
    ...original,
    hireCents, totalCents, soloRate, dualRate, reason, payload,
    lines: { ...original.lines, hire },
    reviewedHireCents: hourly === undefined ? hireCents : null,
    reviewedHourlyRates,
    basis: flightInvoiceBasis(flight),
  };
}
