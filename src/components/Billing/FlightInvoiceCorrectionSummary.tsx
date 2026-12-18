import type { XeroPortalInvoice } from '../../lib/xeroMemberBalance';

export function FlightInvoiceCorrectionSummary({ invoice }: { invoice: XeroPortalInvoice }) {
  const correction = invoice.flightCorrection;
  if (!correction) return null;

  const money = new Intl.NumberFormat('en-AU', { style: 'currency', currency: invoice.currency });
  const rates = [
    correction.soloRate === undefined ? null : `Solo ${money.format(correction.soloRate)}/hr`,
    correction.dualRate === undefined ? null : `Dual ${money.format(correction.dualRate)}/hr`,
  ].filter(Boolean);
  return (
    <div className="mt-2 min-w-0 whitespace-normal text-xs leading-5 text-slate-600 dark:text-slate-300">
      <strong className="text-slate-900 dark:text-slate-100">Corrected flight charge {money.format(correction.total)}</strong>
      <div>{correction.adjustment < 0 ? 'Credit' : 'Additional charge'} {money.format(Math.abs(correction.adjustment))}
        {rates.length ? ` · ${rates.join(' · ')}` : ''}
      </div>
    </div>
  );
}
