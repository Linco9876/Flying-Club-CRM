import {
  cleanFlightText as clean, flightMoneyCents as cents, flightHireHours, flightInvoiceBasis, ManualFlightReviewError, type ReviewedHourlyRates,
} from './manualFlightInvoiceQuote.ts';
import { invoiceLineAmount } from './xeroFlightInvoiceAmounts.ts';

const fuel = (line: any) => /^(temporary\s+)?fuel levy$/i.test(clean(line.name));

export function fuelLevyCents(quote: any): number {
  if (!Array.isArray(quote?.lines?.levies)) return 0;
  return quote.lines.levies.filter(fuel).reduce((sum: number, line: any) =>
    sum + cents(line.quantity * line.unitAmount), 0);
}

// The issued payload is hire, then itemised levies, then any scholarship.
// Only drop lines that can be identified from both parts of the approval.
export function withoutFuelLevy(quote: any) {
  const amount = fuelLevyCents(quote);
  const items = quote.payload?.LineItems;
  const levies = quote.lines?.levies;
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > quote.levyCents || !Array.isArray(items) ||
      quote.hireCents + quote.levyCents + (quote.scholarshipCents ?? 0) !== quote.totalCents ||
      items.length !== 1 + levies.length + (quote.scholarshipCents ? 1 : 0) ||
      levies.some((line: any, i: number) => {
        const item = items[i + 1];
        return !clean(item.Description).startsWith(line.name + ' - ') ||
          Number(item.Quantity) !== line.quantity || Number(item.UnitAmount) !== line.unitAmount;
      })) throw new ManualFlightReviewError('The original fuel levy could not be verified. Check the invoice in Xero.');
  return {
    ...quote, levyCents: quote.levyCents - amount, totalCents: quote.totalCents - amount,
    lines: { ...quote.lines, levies: levies.filter((line: any) => !fuel(line)) },
    payload: { ...quote.payload, LineItems: items.filter((_: any, i: number) => !i || i > levies.length || !fuel(levies[i - 1])) },
  };
}

export function priceIssuedFlightCorrection(flight: any, approved: any, body: any, hourlyAllowed: boolean) {
  const reason = clean(body.reason);
  if (reason.length < 5 || reason.length > 500) {
    throw new ManualFlightReviewError('Enter the reason for correcting this charge (5–500 characters).');
  }

  const { chargeCorrection: _pending, ...original } = body.removeFuelLevy === true ? withoutFuelLevy(approved) : approved;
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

    // Reprice only the hours entered. Preserve fixed surcharges and any retained levies.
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
  if (totalCents === approved.totalCents && original.levyCents === approved.levyCents) {
    throw new ManualFlightReviewError(fuelLevyCents(approved) > 0
      ? 'The hire and levy are unchanged. To remove fuel, edit the original invoice and select Remove fuel levy.'
      : 'The corrected amount must differ from the approved charge.');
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
