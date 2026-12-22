import { flightInvoiceAmounts } from './xeroFlightInvoiceAmounts.ts';

export const FLIGHT_INVOICE_CUTOVER = '2026-12-01T00:00:00+11:00';
export const MANUAL_FLIGHT_ACTIONS = new Set([
  'list-manual-flight-invoices', 'preview-manual-flight-invoice', 'approve-manual-flight-invoice',
  'share-manual-flight-charge',
  'exclude-manual-flight-invoice', 'retry-manual-flight-invoice', 'refresh-manual-flight-invoice',
  'get-manual-flight-prepaid-balance', 'preview-manual-flight-credit', 'apply-manual-flight-credit', 'confirm-manual-flight-credit-review',
  'resolve-manual-flight-invoice-correction', 'deliver-manual-flight-invoice',
  'preview-flight-overpayment', 'apply-flight-overpayment', 'resume-flight-overpayment', 'cancel-flight-overpayment',
  'preview-issued-flight-correction', 'save-issued-flight-correction', 'discard-stale-issued-flight-correction',
  'preview-flight-invoice-edit', 'submit-flight-invoice-edit', 'approve-flight-invoice-edit', 'resume-flight-invoice-edit',
  'cancel-flight-invoice-edit',
  'void-manual-flight-invoice', 'preview-flight-replacement', 'issue-flight-replacement', 'recover-flight-replacement',
]);

export const cleanFlightText = (value: unknown) => String(value ?? '').trim();
export const flightMoneyCents = (value: unknown) => value == null || value === '' ? NaN : Math.round(Number(value) * 100);
export const validFlightUuid = (value: unknown) => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(cleanFlightText(value));
const epoch = (value: unknown) => value == null ? null : new Date(String(value)).getTime() / 1000;
const optionalNumber = (value: unknown) => value == null ? null : Number(value);

export function flightInvoiceBasis(f: any) {
  return [f.booking_id, f.student_id, f.aircraft_id, f.instructor_id,
    epoch(f.start_time), epoch(f.end_time), optionalNumber(f.start_tach), optionalNumber(f.end_tach),
    optionalNumber(f.flight_duration), optionalNumber(f.dual_time), optionalNumber(f.solo_time), optionalNumber(f.passengers),
    f.external_instructor_name, f.private_aircraft_registration, f.private_aircraft_type, f.payment_type, f.flight_type_id,
    optionalNumber(f.calculated_cost), optionalNumber(f.total_cost), optionalNumber(f.aircraft_levy_amount), f.aircraft_levy_snapshot,
    f.has_shared_charge, f.charge_split_status, f.is_test_mode, f.stripe_mode, f.xero_payment_id, f.stripe_payment_intent_id, f.financial_capture_suppressed, f.charge_split, optionalNumber(f.charge_split_gross)];
}

// Keep this field order in sync with private.manual_flight_invoice_booking_basis.
export function manualFlightBookingBasis(booking: any) {
  return booking ? [booking.aircraft_id, booking.instructor_id, booking.external_instructor_name,
    booking.supervising_instructor_id, epoch(booking.start_time), epoch(booking.end_time),
    booking.student_id, booking.is_guest_booking, booking.guest_name, booking.casual_contact_id,
    booking.trial_flight_voucher_id, booking.flight_type_id, booking.payment_type,
    booking.private_aircraft_registration, booking.private_aircraft_type] : null;
}

export function onlyFlightInvoiceEndTimeChanged(approved: unknown, current: unknown[]) {
  // The wall-clock end time is separate from the meter readings and billable hours.
  const endTime = 5;
  if (!Array.isArray(approved) || approved.length !== current.length ||
      !Number.isFinite(approved[endTime]) || !Number.isFinite(current[endTime]) ||
      approved[endTime] === current[endTime]) return false;
  const updatedBasis = [...approved];
  updatedBasis[endTime] = current[endTime];
  return JSON.stringify(updatedBasis) === JSON.stringify(current);
}

export function manualFlightRateMode(name: unknown) {
  const value = cleanFlightText(name).toLowerCase().replace(/[\s_-]/g, '');
  return value === 'prepaid' ? 'prepaid' : value === 'payg' ? 'payg' : 'other';
}

export class ManualFlightReviewError extends Error {}
export class FlightHireReviewError extends ManualFlightReviewError {}

export const flightScholarshipDescription = 'BFC Scholarship Contribution';

export function invoiceHasFlightScholarship(invoice: any, quote: any) {
  if (!quote.scholarshipCents) return true;
  const expected = quote.scholarshipLine;
  return Boolean(expected && Array.isArray(invoice?.LineItems) && invoice.LineItems.some((line: any) =>
    cleanFlightText(line.Description) === flightScholarshipDescription &&
    cleanFlightText(line.ItemCode).toUpperCase() === cleanFlightText(expected.ItemCode).toUpperCase() &&
    cleanFlightText(line.AccountCode) === expected.AccountCode && cleanFlightText(line.TaxType) === expected.TaxType &&
    flightMoneyCents(Number(line.Quantity) * Number(line.UnitAmount)) === quote.scholarshipCents));
}

export type ReviewedHourlyRates = { soloCents?: number; dualCents?: number };

export function flightHireHours(flight: { solo_time: unknown; dual_time: unknown; external_instructor_name?: unknown }) {
  const solo = Number(flight.solo_time);
  const dual = Number(flight.dual_time);
  return flight.external_instructor_name ? { solo: solo + dual, dual: 0 } : { solo, dual };
}

export function priceManualFlight(
  flight: any, rate: any, levies: any[], day: string, reviewedHireCents?: number, reviewedHourlyRates?: ReviewedHourlyRates,
) {
  const hours = Number(flight.flight_duration);
  const dual = Number(flight.dual_time);
  const solo = Number(flight.solo_time);
  const booking = Array.isArray(flight.booking) ? flight.booking[0] : flight.booking;
  const hasInstructor = Boolean(flight.instructor_id || booking?.instructor_id);
  if (!Number.isFinite(hours) || hours <= 0 || !Number.isFinite(dual) || !Number.isFinite(solo) ||
      dual < 0 || solo < 0 || Math.abs(dual + solo - hours) > 0.051 ||
      (dual > 0 && !hasInstructor && !flight.external_instructor_name)) {
    throw new ManualFlightReviewError('Correct the logged hours and dual/solo split before invoicing.');
  }
  if (!rate || !['tach', 'flat', 'per_pax'].includes(rate.charge_type)) {
    throw new ManualFlightReviewError('Choose a billable aircraft rate or mark the flight as no invoice.');
  }
  if (rate.charge_type === 'tach' && (flight.start_tach == null || flight.end_tach == null ||
      !Number.isFinite(Number(flight.start_tach)) || !Number.isFinite(Number(flight.end_tach)) ||
      Math.abs(Number(flight.end_tach) - Number(flight.start_tach) - hours) > 0.051)) {
    throw new ManualFlightReviewError('Check the start and end tach readings against the billable hours.');
  }
  const soloRate = Number(rate.solo_rate);
  const dualRate = flight.external_instructor_name ? soloRate : Number(rate.dual_rate);
  const flat = Number(rate.flat_surcharge ?? 0);
  const weekend = Number(rate.weekend_surcharge ?? 0);
  if ([soloRate, dualRate, flat, weekend].some(value => !Number.isFinite(value) || value < 0)) {
    throw new ManualFlightReviewError('Check the saved aircraft pricing.');
  }
  const weekday = new Date(day + 'T00:00:00Z').getUTCDay();
  const surcharge = flat + ([0, 6].includes(weekday) ? weekend : 0);
  const useDualRate = hasInstructor && !flight.external_instructor_name;
  const baseRate = useDualRate ? dualRate : soloRate;
  const hire = (rate.charge_type === 'flat' ? baseRate : rate.charge_type === 'per_pax'
    ? baseRate * Math.max(1, Number(flight.passengers ?? 1)) : baseRate * hours) + surcharge;
  const useDefaultHourlyHire = rate.charge_type === 'tach' && !reviewedHourlyRates && reviewedHireCents === undefined;
  const configuredHireCents = flightMoneyCents(hire);
  const reviewedSoloRate = reviewedHourlyRates?.soloCents === undefined ? soloRate : reviewedHourlyRates.soloCents / 100;
  const reviewedDualRate = flight.external_instructor_name ? reviewedSoloRate
    : reviewedHourlyRates?.dualCents === undefined ? dualRate : reviewedHourlyRates.dualCents / 100;
  const hourlyHireInCents = (solo * reviewedSoloRate + dual * reviewedDualRate + surcharge) * 100;
  const hireCents = reviewedHourlyRates
    ? Math.round(hourlyHireInCents + Math.abs(hourlyHireInCents) * Number.EPSILON)
    : reviewedHireCents ?? configuredHireCents;
  if (reviewedHourlyRates && (!Number.isSafeInteger(hireCents) || hireCents <= 0)) {
    throw new FlightHireReviewError('Enter hourly rates that give the flight a positive hire amount.');
  }
  const levyCents = flightMoneyCents(levies.reduce((sum, l) => sum + Number(l.amount) * (l.basis === 'hour' ? hours : 1), 0));
  if (!Number.isSafeInteger(hireCents) || hireCents <= 0 || !Number.isSafeInteger(levyCents) || levyCents < 0) {
    throw new ManualFlightReviewError('Enter a valid aircraft hire amount.');
  }
  const totalCents = hireCents + levyCents;
  const lines = flightInvoiceAmounts({
    cost: totalCents / 100, quantity: rate.charge_type === 'tach' ? hours : 1,
    flightHours: hours, levyAmount: levyCents / 100, levySnapshot: levies, splitGross: null,
  });
  return {
    configuredHireCents, hireCents, levyCents, totalCents, lines, clubFundedCents: null,
    // Keep the rates actually billed for corrections to the issued invoice.
    soloRate: useDefaultHourlyHire ? baseRate : reviewedSoloRate,
    dualRate: useDefaultHourlyHire ? baseRate : reviewedDualRate,
    hourlyHireBasis: useDefaultHourlyHire ? (useDualRate ? 'dual' as const : 'solo' as const) : undefined,
  };
}

export function priceApprovedFlightSplit(flight: any, approval: any, rate: any) {
  const memberCents = flightMoneyCents(approval?.member_amount);
  const grossCents = flightMoneyCents(approval?.gross);
  const hours = Number(flight.flight_duration);
  const memberHours = approval?.proposal?.basis === 'hours' && Array.isArray(approval?.allocations)
    ? approval.allocations.filter((line: any) => line.destination === 'payment').reduce((sum: number, line: any) => sum + Number(line.value), 0)
    : null;
  if (flight.charge_split_status !== 'approved' || !Number.isSafeInteger(memberCents) || memberCents <= 0 ||
      memberCents !== flightMoneyCents(flight.calculated_cost) || grossCents !== flightMoneyCents(flight.charge_split_gross) ||
      memberCents > grossCents || hours !== Number(approval?.flight_hours) || !Array.isArray(approval?.allocations) ||
      memberCents !== approval.allocations.filter((line: any) => line.destination === 'payment')
        .reduce((sum: number, line: any) => sum + flightMoneyCents(line.amount), 0)) {
    throw new ManualFlightReviewError('The approved member allocation no longer matches the flight. Review the split before invoicing.');
  }
  const lines = flightInvoiceAmounts({
    cost: memberCents / 100, quantity: memberHours ?? hours, flightHours: hours,
    levyAmount: Number(flight.aircraft_levy_amount), levySnapshot: flight.aircraft_levy_snapshot, splitGross: grossCents / 100,
  });
  const levyCents = lines.levies.reduce((sum, line) => sum + flightMoneyCents(line.quantity * line.unitAmount), 0);
  return {
    configuredHireCents: memberCents - levyCents, hireCents: memberCents - levyCents,
    levyCents, totalCents: memberCents, lines, soloRate: Number(rate?.solo_rate ?? 0),
    dualRate: Number(rate?.dual_rate ?? 0), clubFundedCents: grossCents - memberCents,
  };
}

export const isUnapprovedFlightInvoice = (status: unknown) => status === 'DRAFT' || status === 'SUBMITTED';

export function verifyManualFlightInvoice(
  invoice: any, contactId: string, invoiceId?: string, invoiceNumber?: string, allowUnapproved = false,
) {
  const totalCents = flightMoneyCents(invoice?.Total);
  const dueCents = flightMoneyCents(invoice?.AmountDue);
  const unapproved = allowUnapproved && isUnapprovedFlightInvoice(invoice?.Status) &&
    dueCents === totalCents && flightMoneyCents(invoice?.AmountPaid ?? 0) === 0 &&
    flightMoneyCents(invoice?.AmountCredited ?? 0) === 0;
  if (!validFlightUuid(invoice?.InvoiceID) || !cleanFlightText(invoice.InvoiceNumber) || (invoiceId && invoiceId !== invoice.InvoiceID) ||
      (invoiceNumber && invoiceNumber !== invoice.InvoiceNumber) || invoice.Contact?.ContactID !== contactId ||
      invoice.HasValidationErrors || invoice.Type !== 'ACCREC' || invoice.CurrencyCode !== 'AUD' ||
      (!unapproved && !['AUTHORISED','PAID'].includes(invoice.Status)) || !Number.isSafeInteger(totalCents) || totalCents <= 0 ||
      !Number.isSafeInteger(dueCents) || dueCents < 0 || dueCents > totalCents ||
      (invoice.Status === 'PAID' && dueCents !== 0)) {
    throw new ManualFlightReviewError('Check the invoice contact, currency, status and balance in Xero.');
  }
  return { totalCents, dueCents };
}

export function xeroFlightInvoiceDay(invoice: any) {
  const value = cleanFlightText(invoice?.DateString || invoice?.Date);
  const jsonDate = /^\/Date\((-?\d+)(?:([+-])(\d{2})(\d{2}))?\)\/$/.exec(value);
  if (!jsonDate) return /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : '';
  const [, stamp, sign, hours = '0', minutes = '0'] = jsonDate;
  const offset = (Number(hours) * 60 + Number(minutes)) * (sign === '-' ? -1 : 1);
  const parsed = new Date(Number(stamp) + offset * 60_000);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString().slice(0, 10) : '';
}

export function verifyManualFlightInvoiceLines(invoice: any, quote: any) {
  const date = xeroFlightInvoiceDay(invoice);
  if (date !== quote.flightDate || invoice.LineAmountTypes !== 'Inclusive' || !Array.isArray(invoice.LineItems)) {
    throw new ManualFlightReviewError('Verify the flight date and GST-inclusive invoice lines in Xero.');
  }
  if (quote.payload?.LineItems && quote.dueDate) {
    const dueDate = xeroFlightInvoiceDay({ DateString: invoice.DueDateString, Date: invoice.DueDate });
    if (dueDate !== quote.dueDate) throw new ManualFlightReviewError('The invoice due date in Xero differs from the approved payment terms.');
    // Xero can return the catalogue's item-code casing instead of the casing sent in the approval.
    const lineSignature = (line: any) => [
      cleanFlightText(line.Description),
      cleanFlightText(line.AccountCode),
      cleanFlightText(line.TaxType),
      cleanFlightText(line.ItemCode).toUpperCase(),
    ].join('\n');
    const verifiedLines = invoice.LineItems.map(lineSignature).sort();
    const approvalLines = quote.payload.LineItems.map(lineSignature).sort();
    if (JSON.stringify(verifiedLines) !== JSON.stringify(approvalLines)) {
      throw new ManualFlightReviewError('Check the Xero invoice line accounts, GST codes and item codes against the approved charge.');
    }
  }
  const expectations = quote.lines.levies.map((line: any) => ({
    name: line.name, cents: flightMoneyCents(line.quantity * line.unitAmount),
  }));
  const lines: any[] = [...invoice.LineItems];
  if (quote.scholarshipCents) {
    const index = lines.findIndex(line => invoiceHasFlightScholarship({ LineItems: [line] }, quote));
    if (index === -1) throw new ManualFlightReviewError('Verify the approved scholarship contribution line in Xero.');
    lines.splice(index, 1);
  }
  for (const expected of expectations) {
    const index = lines.findIndex(item => cleanFlightText(item.Description).toLowerCase().includes(expected.name.toLowerCase()) &&
      flightMoneyCents(Number(item.Quantity) * Number(item.UnitAmount)) === expected.cents);
    if (index === -1) throw new ManualFlightReviewError('The Xero invoice is missing an approved levy line.');
    lines.splice(index, 1);
  }
  const hireCents = lines.reduce((sum, line) => sum + flightMoneyCents(Number(line.Quantity) * Number(line.UnitAmount)), 0);
  if (hireCents !== quote.hireCents) throw new ManualFlightReviewError('The Xero hire line differs from the reviewed charge.');
}
