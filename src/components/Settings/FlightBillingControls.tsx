import React from 'react';

export function FlightBillingControls({ canEdit }: { canEdit: boolean }) {
  return <section className="rounded-xl border border-blue-200 bg-white p-5 shadow-sm dark:bg-slate-900">
    <h3 className="text-lg font-semibold">Flight invoice approval</h3>
    <p className="mt-2 text-sm">Flights from 1 December 2026 are available for review. Each charge needs an administrator’s approval before posting to Xero. Prepaid credit has a separate approval and PAYG receipts are matched in Xero.</p>
    {canEdit && <p className="mt-2 text-sm font-medium">Open Financial Dashboard → Flight invoice approvals to review the queue.</p>}
  </section>;
}
