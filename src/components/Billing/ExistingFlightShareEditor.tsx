import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { sharedFlightAmounts, type SharedFlightChargeDraft } from '../../utils/sharedFlightCharge';
import { loadPagedQuery } from '../../utils/trainingRecordQueries';
import { SharedFlightChargeEditor } from '../Bookings/SharedFlightChargeEditor';

export function ExistingFlightShareEditor({ pilotId, pilotName, total, disabled, onSave }: {
  pilotId: string;
  pilotName: string;
  total: number;
  disabled: boolean;
  onSave: (secondPayerId: string, secondCents: number) => void;
}) {
  const [draft, setDraft] = useState<SharedFlightChargeDraft>({ payerId: '' });
  const [members, setMembers] = useState<{ id: string; name: string }[]>();
  const [error, setError] = useState('');
  const amounts = sharedFlightAmounts(total, draft.editedAmount);

  useEffect(() => {
    let active = true;
    void loadPagedQuery<{ id: string; name: string }>((from, to) => supabase.from('users')
      .select('id,name').eq('is_active', true).or('portal_access_scope.is.null,portal_access_scope.eq.full')
      .neq('id', pilotId).order('name').order('id').range(from, to)).then(result => {
      if (!active) return;
      if (result.error) setError('Could not load portal members. Close the split and try again.');
      else setMembers(result.data ?? []);
    });
    return () => { active = false; };
  }, [pilotId]);

  if (error) return <p role="alert">{error}</p>;
  if (!members) return <p role="status">Loading portal members…</p>;
  if (!members.length) return <p role="status">No other active portal members are available.</p>;

  return <fieldset className="space-y-2" disabled={disabled}>
    <SharedFlightChargeEditor draft={draft} onChange={setDraft} pilotName={pilotName} members={members} total={total} />
    <button type="button" className="min-h-10 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
      disabled={!draft.payerId || amounts.secondCents === null}
      onClick={() => {
        if (amounts.secondCents !== null) onSave(draft.payerId, amounts.secondCents);
      }}>Save split payment</button>
  </fieldset>;
}
