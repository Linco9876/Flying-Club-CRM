import { SearchableSelect } from '../common/SearchableSelect';
import { sharedFlightAmounts, type SharedFlightChargeDraft } from '../../utils/sharedFlightCharge';

export function SharedFlightChargeEditor({ draft, onChange, pilotName, members, total }: {
  draft: SharedFlightChargeDraft;
  onChange: (draft: SharedFlightChargeDraft) => void;
  pilotName: string;
  members: { id: string; name: string }[];
  total: number;
}) {
  const amounts = sharedFlightAmounts(total, draft.editedAmount);
  const amountValue = (payer: 'primary' | 'second', cents: number | null) =>
    draft.editedAmount?.payer === payer ? draft.editedAmount.dollars : cents === null ? '' : (cents / 100).toFixed(2);
  const field = 'block min-h-14 w-full min-w-0 sm:min-h-11 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-600 dark:bg-slate-900';

  return (
    <section className="space-y-3 rounded-xl border border-blue-200 bg-blue-50 p-4 dark:border-blue-800 dark:bg-blue-950/30">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Share the flight charge</h3>
        <button type="button" className="min-h-11 text-sm font-semibold text-blue-700 dark:text-blue-300"
          onClick={() => onChange({ payerId: draft.payerId })}>Reset to 50/50</button>
      </div>
      <SearchableSelect aria-label="Second payer" className={field} value={draft.payerId} required
        onChange={event => onChange({ ...draft, payerId: event.target.value })}>
        <option value="">Select the second payer</option>
        {members.map(member => <option key={member.id} value={member.id}>{member.name}</option>)}
      </SearchableSelect>
      <div className="grid grid-cols-2 gap-3">
        <label className="flex min-w-0 flex-col justify-between gap-1 text-sm">
          {pilotName || 'Pilot'} share ($)
          <input className={field} inputMode="decimal" value={amountValue('primary', amounts.primaryCents)}
            onChange={event => onChange({ ...draft, editedAmount: { payer: 'primary', dollars: event.target.value } })} />
        </label>
        <label className="flex min-w-0 flex-col justify-between gap-1 text-sm">
          Second payer share ($)
          <input className={field} inputMode="decimal" value={amountValue('second', amounts.secondCents)}
            onChange={event => onChange({ ...draft, editedAmount: { payer: 'second', dollars: event.target.value } })} />
        </label>
      </div>
      {amounts.secondCents === null && (
        <p role="status" className="text-sm text-amber-800 dark:text-amber-200">
          {total > 0 ? 'Enter a positive share for both payers using up to two decimal places.' : 'Choose a billable rate and enter the flight time to calculate both shares.'}
        </p>
      )}
      <p className="text-sm">Each share is saved for an administrator to invoice separately.</p>
    </section>
  );
}
