import React, { useId, useState } from 'react';
import { Info } from 'lucide-react';

/** Inline help expands in the layout, so it cannot cover another field or escape a table. */
export function XeroSettingHelp({ label, children }: { label: string; children: React.ReactNode }) {
  const id = useId();
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const open = hovered || pinned;
  return <div className="my-1 text-xs normal-case font-normal tracking-normal text-slate-600">
    <button type="button" aria-label={`Help: ${label}`} aria-expanded={open} aria-controls={id}
      onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
      onFocus={() => setHovered(true)} onBlur={() => setHovered(false)}
      onClick={() => { setPinned(value => !value); setHovered(false); }}
      onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setPinned(false); setHovered(false); } }}
      className="inline-flex min-h-9 items-center gap-1 rounded-md px-2 text-blue-700 hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600">
      <Info className="h-4 w-4" aria-hidden="true" />What does this mean?
    </button>
    <div id={id} role="tooltip" hidden={!open} className="mt-1 rounded-lg border border-blue-100 bg-blue-50 p-3 leading-relaxed text-slate-700">{children}</div>
  </div>;
}

export function XeroSetupGuide({ connected }: { connected: boolean }) {
  return <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50 p-4">
    <h4 className="font-semibold text-slate-900">Set up Xero in three steps</h4>
    <ol className="mt-3 grid gap-3 text-sm lg:grid-cols-3">
      <li className="rounded-lg bg-white p-3"><strong>1. Connect the club’s Xero organisation</strong><p className="mt-1 text-slate-600">{connected ? 'Connected. Check the organisation name above is correct.' : 'Click Connect Xero, sign in to Xero, allow access, then return here and confirm the club’s organisation.'} Use your own authorised Xero login; never enter your Xero password into the portal.</p></li>
      <li className="rounded-lg bg-white p-3"><strong>2. Link members and check balances</strong><p className="mt-1 text-slate-600">In a member’s Edit Info, link their existing Xero contact. Check their invoices and credit before creating a new contact. Matching an existing contact avoids duplicates.</p></li>
      <li className="rounded-lg bg-white p-3"><strong>3. Review accounts with your bookkeeper</strong><p className="mt-1 text-slate-600">Load the Xero accounts below. Your bookkeeper can confirm where each type of money belongs. Test invoices, payments and vouchers before separately enabling automatic billing.</p></li>
    </ol>
    <p className="mt-3 text-xs text-slate-600">Connecting Xero does not switch on automatic billing. An “account” below is a bookkeeping category, not a portal login. Saving these settings does not move money between bank accounts.</p>
  </div>;
}
